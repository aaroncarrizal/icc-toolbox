import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { getItem, getSiteFile, saveField } from "./api.ts";
import { listBackups, parseBackupName, writeBackup } from "./backup.ts";
import { simpleDiff } from "./diff.ts";
import { assertIdentity, readIdentity } from "./identity.ts";
import { lintForPush } from "./lint.ts";
import { DOMAIN_ALIASES, fingerprint, readMap, syncState, writeMap, type SiteMap } from "./map.ts";
import { line, type SiteConfig } from "./output.ts";
import { CmsError, type CmsSession } from "./session.ts";
import { verifyItem, verifyRender } from "./verify.ts";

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

async function readCms(session: CmsSession, t: Target): Promise<string> {
  if (t.isDomain && t.alias === DOMAIN_ALIASES.css) {
    return getSiteFile(session, { id: t.id, name: t.name }, "default.css");
  }
  return (await getItem(session, t.id)).fields[t.alias] ?? "";
}

/** Extra paths to render-check: a pushed page's own URL (FR-010). */
function pagePaths(t: Target): string[] {
  if (!t.file?.startsWith("snippets/pages/") || t.alias !== "bodyContent") return [];
  return t.name === "home" ? [] : [`/${t.name}`];
}

/**
 * The write half shared by push and restore: identity recheck, backup of the current CMS value, save,
 * re-read, render check, map update. Returns the failure reason, or null on success.
 */
async function write(
  session: CmsSession,
  config: SiteConfig,
  map: SiteMap,
  t: Target,
  text: string,
): Promise<string | null> {
  assertIdentity(await readIdentity(session, config.url), map);
  const current = await readCms(session, t);
  const backup = await writeBackup(t.id, t.alias, current);
  try {
    await saveField(session, t.id, t.alias, text);
  } catch (err) {
    return `${(err as Error).message} (backup: ${backup})`;
  }
  const bad = (await verifyItem(session, t, t.alias, text)) ?? (await verifyRender(config, pagePaths(t)));
  if (bad) return bad;
  if (t.file) {
    map.files[t.file] = { id: t.id, name: t.name, alias: t.alias, hash: fingerprint(text) };
    await writeMap(map);
  }
  return null;
}

function restoreHint(t: Target): string {
  return `(restore: npm run cms -- restore ${t.id} --yes)`;
}

/** `push <file…>` (FR-008–FR-011): preview by default; with `yes`, back up, publish and verify each file. */
export async function pushFiles(
  session: CmsSession,
  config: SiteConfig,
  map: SiteMap,
  files: string[],
  opts: WriteOpts,
): Promise<void> {
  for (const raw of files) {
    const file = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    const entry = map.files[file];
    if (!entry) {
      line("refused", file, "unmapped: create the item in the CMS, then `npm run cms -- pull`");
      continue;
    }
    const t: Target = { file, id: entry.id, name: entry.name, alias: entry.alias, isDomain: entry.id === map.domain.id };
    if (t.isDomain) {
      line("refused", file, `use \`npm run cms -- ${t.alias === DOMAIN_ALIASES.css ? "css" : "head"} push\``);
      continue;
    }
    if (!existsSync(file)) {
      line("failed", file, "file not found");
      continue;
    }
    const local = await readFile(file, "utf8");

    const lint = lintForPush(local);
    if (lint.length > 0) {
      line("refused", file, lint.join("; "));
      continue;
    }

    const cms = await readCms(session, t);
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
      if (bad) line("failed", file, `${bad}  ${restoreHint(t)}`);
      else line("pushed", file, `${label(t)}  ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } catch (err) {
      line("failed", file, `${(err as Error).message}  ${restoreHint(t)}`);
      if (err instanceof CmsError && /impersonating|no domain|differs from the map/.test(err.message)) return;
    }
  }
}

/** `restore <id> [backupFile]` (FR-012): publish a backup (default: the newest) with the same checks as push. */
export async function restore(
  session: CmsSession,
  config: SiteConfig,
  map: SiteMap,
  id: number,
  backupFile: string | undefined,
  opts: WriteOpts,
): Promise<void> {
  let file = backupFile;
  if (file) {
    const parsed = parseBackupName(file);
    if (!parsed || parsed.id !== id) throw new CmsError(`${file} is not a backup of ${id}`);
    if (!existsSync(file)) throw new CmsError(`${file} not found`);
  } else {
    file = (await listBackups(id))[0]?.file;
    if (!file) throw new CmsError(`no backups for ${id} in debug/cms-backup/`);
  }
  const { alias } = parseBackupName(file)!;
  const text = await readFile(file, "utf8");

  const mapped = Object.entries(map.files).find(([, e]) => e.id === id && e.alias === alias);
  const isDomain = id === map.domain.id;
  const name = mapped?.[1].name ?? (isDomain ? map.domain.name : (await getItem(session, id)).name);
  const t: Target = { file: mapped?.[0] ?? null, id, name, alias, isDomain };

  if (alias !== DOMAIN_ALIASES.css) {
    const lint = lintForPush(text);
    if (lint.length > 0 && !opts.force) {
      line("refused", file, lint.join("; ") + " (use --force to restore it anyway)");
      return;
    }
  }
  const cms = await readCms(session, t);
  if (fingerprint(cms) === fingerprint(text)) {
    line("same", file, `${label(t)} already has this content`);
    return;
  }
  if (!opts.yes) {
    line("would-push", file, `${label(t)}  ${changeSummary(cms, text)}`);
    return;
  }
  const bad = await write(session, config, map, t, text);
  if (bad) line("failed", file, `${bad}  ${restoreHint(t)}`);
  else line("restored", file, label(t));
}

export async function requireMap(): Promise<SiteMap> {
  const map = await readMap();
  if (!map) throw new CmsError("no snippets/.cms-map.json yet — run `npm run cms -- pull` first");
  return map;
}
