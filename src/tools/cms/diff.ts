import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { getItem, getSiteFile, mapLimit, type CmsItem } from "./api.ts";
import { DOMAIN_ALIASES, fingerprint, normalize, syncState, type SiteMap } from "./map.ts";
import { line } from "./output.ts";
import type { CmsSession } from "./session.ts";

/** The CMS's current text for one mapped file. Items are read once each, even when several files share one. */
export function cmsReader(session: CmsSession, map: SiteMap): (file: string) => Promise<string> {
  const items = new Map<number, Promise<CmsItem>>();
  let css: Promise<string> | undefined;
  return async (file) => {
    const entry = map.files[file]!;
    if (entry.id === map.domain.id && entry.alias === DOMAIN_ALIASES.css) {
      css ??= getSiteFile(session, map.domain, "default.css");
      return css;
    }
    if (!items.has(entry.id)) items.set(entry.id, getItem(session, entry.id));
    return (await items.get(entry.id)!).fields[entry.alias] ?? "";
  };
}

/**
 * Changed lines between two texts after `normalize`: the common head and tail are dropped and the middle
 * printed as `-` (CMS) / `+` (local) with line numbers. Not a minimal diff, but enough to see what moved.
 */
export function simpleDiff(cms: string, local: string): string[] {
  const a = normalize(cms).split("\n");
  const b = normalize(local).split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const out: string[] = [];
  for (let i = head; i < a.length - tail; i++) out.push(`  -${String(i + 1).padStart(5)}  ${a[i]}`);
  for (let i = head; i < b.length - tail; i++) out.push(`  +${String(i + 1).padStart(5)}  ${b[i]}`);
  return out;
}

const LABEL = { unchanged: "same", local: "local", remote: "remote", both: "both", unmapped: "unmapped" } as const;

/** Print `same|local|remote|both|unmapped` for each mapped file (or the given files) (FR-007). */
export async function diff(session: CmsSession, map: SiteMap, files: string[], opts: { show: boolean }): Promise<void> {
  const targets = files.length > 0 ? files.map((f) => f.replace(/\\/g, "/").replace(/^\.\//, "")) : Object.keys(map.files);
  const read = cmsReader(session, map);
  const results = await mapLimit(targets, 4, async (file) => {
    const entry = map.files[file];
    if (!entry) return { file, state: "unmapped" as const };
    const cms = await read(file);
    const local = existsSync(file) ? await readFile(file, "utf8") : null;
    // A mapped file that's gone is a local change (syncState alone would call it "unchanged").
    const state =
      local === null
        ? fingerprint(cms) === entry.hash
          ? ("local" as const)
          : ("both" as const)
        : syncState(fingerprint(local), fingerprint(cms), entry.hash);
    return { file, state, cms, local, entry };
  });
  for (const r of results) {
    if (r.state === "unmapped") {
      line("unmapped", r.file, "not in snippets/.cms-map.json (run `cms pull`)");
      continue;
    }
    const id = `${r.entry.name} (${r.entry.id}) ${r.entry.alias}`;
    const detail = r.local === null ? `deleted locally (${id}); \`cms pull\` brings it back` : id;
    line(LABEL[r.state], r.file, r.state === "unchanged" ? "" : detail);
    if (opts.show && r.state !== "unchanged" && r.local !== null) for (const l of simpleDiff(r.cms, r.local)) console.log(l);
  }
}
