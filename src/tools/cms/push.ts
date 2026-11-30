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
 * The write half shared by push and restore: identity recheck, backups, save, re-read, a check that no other
 * field changed, render check, the CSS/head public checks, map update. Returns the failure reason, or null.
 */
async function write(
  session: CmsSession,
  config: SiteConfig,
  map: SiteMap,
  t: Target,
  text: string,
): Promise<string | null> {
  assertIdentity(await readIdentity(session, config.url), map);
  const current = await readField(session, t, t.alias);
  const others = await snapshotOthers(session, t, t.alias);
  const backup = await writeBackup(t.id, t.alias, current);
  // A Website-node save rewrites both stylesheet files: keep a copy of the one we aren't changing too.
  if (t.isDomain) {
    for (const a of Object.keys(SITE_FILE_ALIASES)) if (a !== t.alias) await writeBackup(t.id, a, others[a] ?? "", true);
  }
  try {
    await saveField(session, t.id, t.alias, text);
  } catch (err) {
    return `${(err as Error).message} (backup: ${backup})`;
  }
  const bad =
    (await verifyItem(session, t, t.alias, text)) ??
    compareOthers(others, await snapshotOthers(session, t, t.alias)) ??
    (await verifyRender(config, pagePaths(t))) ??
    (t.isDomain && t.alias === DOMAIN_ALIASES.css ? await verifyPublicCss(config, t.id, text) : null) ??
    (t.isDomain && t.alias === DOMAIN_ALIASES.head ? await verifyHead(config, text) : null);
  if (bad) return bad;
  if (t.file) {
    map.files[t.file] = { id: t.id, name: t.name, alias: t.alias, hash: fingerprint(text) };
    await writeMap(map);
  }
  return null;
}

function restoreHint(t: Target): string {
  const alias = t.isDomain ? ` --alias ${t.alias}` : "";
  return `(restore: npm run cms -- restore ${t.id}${alias} --yes)`;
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
    try {
      const bad = await write(session, config, map, t, local);
      if (bad) line("failed", file, bad.startsWith("published, but") ? bad : `${bad}  ${restoreHint(t)}`);
      else line("pushed", file, `${label(t)}  ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } catch (err) {
      line("failed", file, `${(err as Error).message}  ${restoreHint(t)}`);
      if (err instanceof CmsError && /impersonating|no domain|differs from the map/.test(err.message)) return;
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
  const bad = await write(session, config, map, t, text);
  if (bad) line("failed", file, bad.startsWith("published, but") ? bad : `${bad}  ${restoreHint(t)}`);
  else line("restored", file, label(t));
}

export async function requireMap(): Promise<SiteMap> {
  const map = await readMap();
  if (!map) throw new CmsError("no snippets/.cms-map.json yet — run `npm run cms -- pull` first");
  return map;
}
