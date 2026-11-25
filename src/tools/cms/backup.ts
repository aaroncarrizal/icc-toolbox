import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Git-ignored (`debug/` is in .gitignore), per FR-009. */
export const BACKUP_DIR = "debug/cms-backup";

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function extFor(alias: string): string {
  return alias === "defaultSiteStylesheet" || alias === "siteStylesheet" ? "css" : "html";
}

/** Save the item's current value before it's overwritten: `<id>-<alias>-<YYYYMMDDTHHmmssZ>.<ext>`, raw text. */
export async function writeBackup(id: number, alias: string, text: string): Promise<string> {
  await mkdir(BACKUP_DIR, { recursive: true });
  const file = join(BACKUP_DIR, `${id}-${alias}-${stamp()}.${extFor(alias)}`).replace(/\\/g, "/");
  await writeFile(file, text);
  return file;
}

export interface BackupFile {
  file: string;
  id: number;
  alias: string;
  stamp: string;
}

/** Backups for one item, newest first. */
export async function listBackups(id: number, alias?: string): Promise<BackupFile[]> {
  if (!existsSync(BACKUP_DIR)) return [];
  const out: BackupFile[] = [];
  for (const name of await readdir(BACKUP_DIR)) {
    const m = /^(\d+)-([A-Za-z0-9_]+)-(\d{8}T\d{6}Z)\.(html|css)$/.exec(name);
    if (!m || Number(m[1]) !== id || (alias && m[2] !== alias)) continue;
    out.push({ file: `${BACKUP_DIR}/${name}`, id, alias: m[2]!, stamp: m[3]! });
  }
  return out.sort((a, b) => b.stamp.localeCompare(a.stamp));
}

export function parseBackupName(file: string): { id: number; alias: string } | null {
  const m = /(?:^|[\\/])(\d+)-([A-Za-z0-9_]+)-\d{8}T\d{6}Z\.(html|css)$/.exec(file);
  return m ? { id: Number(m[1]), alias: m[2]! } : null;
}
