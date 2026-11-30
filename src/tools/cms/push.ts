import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { getItem, readField, saveField, SITE_FILE_ALIASES } from "./api.ts";
import { listBackups, parseBackupName, writeBackup } from "./backup.ts";
import { simpleDiff } from "./diff.ts";
import { assertIdentity, readIdentity } from "./identity.ts";
import { lintForPush } from "./lint.ts";
import { DOMAIN_ALIASES, fingerprint, readMap, syncState, writeMap, type SiteMap } from "./map.ts";
import { line, type SiteConfig } from "./output.ts";
import { CmsError, type CmsSession } from "./session.ts";
import { compareOthers, snapshotOthers, verifyHead, verifyItem, verifyPublicCss, verifyRender } from "./verify.ts";

export interface WriteOpts {
  yes: boolean;
  force: boolean;
}

interface Target {
  /** The local file mapped to this (id, alias), if any. */
  file: string | null;
  id: number;
  name: string;
  alias: string;
  isDomain: boolean;
}

function label(t: Target): string {
  return `${t.name} (${t.id}) ${t.alias}`;
}

function changeSummary(before: string, after: string): string {
  const lines = simpleDiff(before, after);
  const plus = lines.filter((l) => l.startsWith("  +")).length;
  const minus = lines.filter((l) => l.startsWith("  -")).length;
  return `+${plus}/-${minus} lines`;
}

/** Only HTML goes through the pre-publish lint; stylesheets don't have its pitfalls. */
function lintable(alias: string): boolean {
  return !(alias in SITE_FILE_ALIASES);
}

/** Extra paths to render-check: a pushed page's own URL (FR-010). */
function pagePaths(t: Target): string[] {
  if (!t.file?.startsWith("snippets/pages/") || t.alias !== "bodyContent") return [];
  return t.name === "home" ? [] : [`/${t.name}`];
}

/**
 * What a write did. `saved` says how far it got, which decides whether a restore makes sense:
 * "no" (failed before the save: nothing changed in the CMS), "maybe" (the save request itself failed),
 * "yes" (the CMS has new content; a later check failed). `stop` = identity problem: don't try more files.
 */
type WriteResult = { ok: true } | { ok: false; reason: string; saved: "no" | "maybe" | "yes"; stop?: boolean };

function isIdentityError(err: unknown): boolean {
  return err instanceof CmsError && /impersonating|no domain|differs from the map/.test(err.message);
}

/**
 * The write half shared by push and restore: identity recheck, backups, save, re-read (then the map is
 * updated, since the CMS now holds `text`), a check that no other field changed, render check, the CSS/head
 * public checks. Never throws.
 */
async function write(session: CmsSession, config: SiteConfig, map: SiteMap, t: Target, text: string): Promise<WriteResult> {
  let others: Record<string, string>;
  let backup: string;
  try {
    assertIdentity(await readIdentity(session, config.url), map);
    const current = await readField(session, t, t.alias);
    others = await snapshotOthers(session, t, t.alias);
    backup = await writeBackup(t.id, t.alias, current);
    // A Website-node save rewrites both stylesheet files: keep a copy of the one we aren't changing too.
    if (t.isDomain) {
      for (const a of Object.keys(SITE_FILE_ALIASES)) if (a !== t.alias) await writeBackup(t.id, a, others[a] ?? "", true);
    }
  } catch (err) {
    return { ok: false, reason: `${(err as Error).message} (nothing was published)`, saved: "no", stop: isIdentityError(err) };
  }
  try {
    await saveField(session, t.id, t.alias, text);
  } catch (err) {
    return { ok: false, reason: `${(err as Error).message} (backup: ${backup})`, saved: "maybe" };
  }
  try {
    const mismatch = await verifyItem(session, t, t.alias, text);
    if (mismatch) return { ok: false, reason: mismatch, saved: "yes" };
    // The CMS holds exactly what we pushed: record it now, so a later check failing (e.g. CDN lag) doesn't
    // leave the map stale and make the next push look like a remote change.
    if (t.file) {
      map.files[t.file] = { id: t.id, name: t.name, alias: t.alias, hash: fingerprint(text) };
      await writeMap(map);
    }
    const bad =
      compareOthers(others, await snapshotOthers(session, t, t.alias)) ??
      (await verifyRender(config, pagePaths(t))) ??
      (t.isDomain && t.alias === DOMAIN_ALIASES.css ? await verifyPublicCss(config, t.id, text) : null) ??
      (t.isDomain && t.alias === DOMAIN_ALIASES.head ? await verifyHead(config, text) : null);
    return bad ? { ok: false, reason: bad, saved: "yes" } : { ok: true };
  } catch (err) {
    return { ok: false, reason: `published, but a check couldn't run: ${(err as Error).message}`, saved: "yes" };
  }
}

function restoreHint(t: Target): string {
  const alias = t.isDomain ? ` --alias ${t.alias}` : "";
  return `(restore: npm run cms -- restore ${t.id}${alias} --yes)`;
}

/**
 * Print a failed write. The restore hint only appears when the CMS may have changed, and not for CDN lag
 * (the CMS already has the right content there).
 */
function reportFailure(item: string, t: Target, r: Extract<WriteResult, { ok: false }>): void {
  const hint = r.saved !== "no" && !r.reason.startsWith("published, but the public stylesheet");
  line("failed", item, hint ? `${r.reason}  ${restoreHint(t)}` : r.reason);
}

/**
 * `push <file…>` (FR-008–FR-011), and `css push` / `head push` via `domain: true`: preview by default; with
 * `yes`, back up, publish and verify each file.
 */
export async function pushFiles(
  session: CmsSession,
  config: SiteConfig,
  map: SiteMap,
  files: string[],
  opts: WriteOpts & { domain?: boolean },
): Promise<void> {
  for (const raw of files) {
    const file = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    const entry = map.files[file];
    if (!entry) {
      line("refused", file, "unmapped: create the item in the CMS, then `npm run cms -- pull`");
      continue;
    }
    const t: Target = { file, id: entry.id, name: entry.name, alias: entry.alias, isDomain: entry.id === map.domain.id };
    if (t.isDomain && !opts.domain) {
      line("refused", file, `use \`npm run cms -- ${t.alias === DOMAIN_ALIASES.css ? "css" : "head"} push\``);
      continue;
    }
    if (!existsSync(file)) {
      line("failed", file, "file not found");
      continue;
    }
    const local = await readFile(file, "utf8");
    if (t.isDomain && t.alias === DOMAIN_ALIASES.css && local.trim() === "") {
      line("refused", file, "is empty: refusing to publish an empty dealer stylesheet");
      continue;
    }

    const lint = lintable(t.alias) ? lintForPush(local) : [];
    if (lint.length > 0) {
      line("refused", file, lint.join("; "));
      continue;
    }

    const cms = await readField(session, t, t.alias);
    if (fingerprint(local) === fingerprint(cms)) {
      line("same", file, "nothing to push");
      continue;
    }
    const state = syncState(fingerprint(local), fingerprint(cms), entry.hash);
    if ((state === "remote" || state === "both") && !opts.force) {
      line("refused", file, `${state}: the CMS changed since the last pull (use --force to overwrite it)`);
      for (const l of simpleDiff(cms, local)) console.log(l);
      continue;
    }

    if (!opts.yes) {
      line("would-push", file, `${label(t)}  ${changeSummary(cms, local)}`);
      continue;
    }
    const started = Date.now();
    const r = await write(session, config, map, t, local);
    if (r.ok) {
      line("pushed", file, `${label(t)}  ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } else {
      reportFailure(file, t, r);
      if (r.stop) return;
    }
  }
}

/**
 * `restore <id> [backupFile] [--alias <alias>]` (FR-012): publish a backup (default: the newest for that id,
 * or for that id + alias) with the same checks as push.
 */
export async function restore(
  session: CmsSession,
  config: SiteConfig,
  map: SiteMap,
  id: number,
  backupFile: string | undefined,
  opts: WriteOpts & { alias?: string },
): Promise<void> {
  let file = backupFile;
  if (file) {
    const parsed = parseBackupName(file);
    if (!parsed || parsed.id !== id) throw new CmsError(`${file} is not a backup of ${id}`);
    if (!existsSync(file)) throw new CmsError(`${file} not found`);
  } else {
    const backups = await listBackups(id, opts.alias);
    if (backups.length === 0) throw new CmsError(`no backups for ${id}${opts.alias ? ` ${opts.alias}` : ""} in debug/cms-backup/`);
    const aliases = new Set(backups.map((b) => b.alias));
    if (aliases.size > 1) {
      throw new CmsError(`${id} has backups of several fields (${[...aliases].join(", ")}): pick one with --alias`);
    }
    file = backups[0]!.file;
  }
  const { alias } = parseBackupName(file)!;
  const text = await readFile(file, "utf8");

  const mapped = Object.entries(map.files).find(([, e]) => e.id === id && e.alias === alias);
  const isDomain = id === map.domain.id;
  const name = mapped?.[1].name ?? (isDomain ? map.domain.name : (await getItem(session, id)).name);
  const t: Target = { file: mapped?.[0] ?? null, id, name, alias, isDomain };

  if (lintable(alias)) {
    const lint = lintForPush(text);
    if (lint.length > 0 && !opts.force) {
      line("refused", file, lint.join("; ") + " (use --force to restore it anyway)");
      return;
    }
  }
  const cms = await readField(session, t, alias);
  if (fingerprint(cms) === fingerprint(text)) {
    line("same", file, `${label(t)} already has this content`);
    return;
  }
  if (!opts.yes) {
    line("would-push", file, `${label(t)}  ${changeSummary(cms, text)}`);
    return;
  }
  const r = await write(session, config, map, t, text);
  if (r.ok) line("restored", file, label(t));
  else reportFailure(file, t, r);
}

export async function requireMap(): Promise<SiteMap> {
  const map = await readMap();
  if (!map) throw new CmsError("no snippets/.cms-map.json yet — run `npm run cms -- pull` first");
  return map;
}
