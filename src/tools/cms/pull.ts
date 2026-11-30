import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getItem, getNodes, getSiteFile, mapLimit, walk, type TreeNode } from "./api.ts";
import {
  alwaysWritten,
  DOMAIN_ALIASES,
  fileFor,
  fingerprint,
  readMap,
  writeMap,
  type ItemKind,
  type SiteMap,
} from "./map.ts";
import { line } from "./output.ts";
import type { CmsSession } from "./session.ts";

export interface PullItem {
  kind: ItemKind;
  id: number;
  name: string;
  /** Snippet folder path below `snippets/` (empty for top-level snippets, pages and the domain). */
  folder: string[];
  fields: Record<string, string>;
}

/** Characters a CMS name may have and still be used as a file name as-is. */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

function safe(name: string): string | null {
  const n = name.trim();
  return SAFE_NAME.test(n) && n !== "." && n !== ".." ? n : null;
}

/**
 * Everything one pull reads (FR-005/FR-005a). With `pages` = null: every snippet (folders kept), the `home`
 * page and the domain node's CSS + head HTML. With `pages`: only those pages.
 */
export async function collectItems(
  session: CmsSession,
  domain: TreeNode,
  pages: string[] | null,
): Promise<PullItem[]> {
  const children = await getNodes(session, domain.id);
  const items: PullItem[] = [];

  const pageNodes: TreeNode[] = [];
  for (const wanted of pages ?? ["home"]) {
    const node = children.find((c) => c.name.trim() === wanted);
    if (!node) {
      line("failed", `page ${wanted}`, "not found under " + domain.name);
      continue;
    }
    pageNodes.push(node);
  }

  const snippetNodes: Array<{ node: TreeNode; folder: string[] }> = [];
  if (pages === null) {
    const root = children.find((c) => c.name === "snippets");
    if (root) {
      await walk(session, root.id, (node, parents) => {
        snippetNodes.push({ node, folder: parents });
        return true;
      });
    } else {
      line("failed", "snippets", `no snippets folder under ${domain.name}`);
    }
  }

  const read = await mapLimit(
    [...pageNodes.map((node) => ({ node, folder: [] as string[], kind: "page" as const })),
     ...snippetNodes.map((s) => ({ ...s, kind: "snippet" as const }))],
    4,
    async (t) => ({ ...t, item: await getItem(session, t.node.id) }),
  );
  for (const { node, folder, kind, item } of read) {
    // Snippet folders are nodes too; only nodes with a `content` field are snippets.
    if (kind === "snippet" && !("content" in item.fields)) continue;
    const name = safe(item.name);
    const badFolder = folder.find((f) => safe(f) === null);
    if (!name || badFolder !== undefined) {
      line("failed", `${kind} ${node.id}`, `name "${badFolder ?? item.name}" can't be used as a file name`);
      continue;
    }
    items.push({ kind, id: item.id, name, folder: folder.map((f) => f.trim()), fields: item.fields });
  }

  if (pages === null) items.push(await domainItem(session, domain, ["css", "head"]));
  return items;
}

/** The domain node with only its dealer CSS (read from default.css) and/or head HTML (`css pull`, `head pull`). */
export async function domainItem(
  session: CmsSession,
  domain: TreeNode,
  which: Array<"css" | "head">,
): Promise<PullItem> {
  const fields: Record<string, string> = {};
  if (which.includes("css")) fields[DOMAIN_ALIASES.css] = await getSiteFile(session, domain, "default.css");
  if (which.includes("head")) {
    fields[DOMAIN_ALIASES.head] = (await getItem(session, domain.id)).fields[DOMAIN_ALIASES.head] ?? "";
  }
  return { kind: "domain", id: domain.id, name: domain.name, folder: [], fields };
}

function withNewline(text: string): string {
  const lf = text.replace(/\r\n?/g, "\n");
  return lf.endsWith("\n") || lf === "" ? lf : lf + "\n";
}

/**
 * Write each (item, alias) to its file and update the map (FR-006). A file with local edits (`local`/`both`,
 * or an existing file not in the map that differs from the CMS) is `skipped` unless `force`.
 */
export async function pull(
  items: PullItem[],
  meta: { account: string; domain: { id: number; name: string } },
  opts: { force: boolean },
): Promise<void> {
  const map: SiteMap = (await readMap()) ?? {
    version: 1,
    account: meta.account,
    domain: meta.domain,
    pulledAt: "",
    files: {},
  };

  // Work out every target path first. Two (item, field) pairs on one path — compared case-insensitively, since
  // Windows file names are — would overwrite each other and leave the map pointing at only one of them, so
  // neither is written (e.g. snippets `Hero` and `hero`, or a snippet folder called `pages`).
  const targets: Array<{ item: PullItem; alias: string; value: string; file: string }> = [];
  for (const item of items) {
    for (const [alias, value] of Object.entries(item.fields)) {
      const file = fileFor(item.kind, item.folder, item.name, alias, DOMAIN_ALIASES);
      if (file) targets.push({ item, alias, value, file });
    }
  }
  const byPath = new Map<string, typeof targets>();
  for (const t of targets) byPath.set(t.file.toLowerCase(), [...(byPath.get(t.file.toLowerCase()) ?? []), t]);

  for (const { item, alias, value, file } of targets) {
    {
      const clash = byPath.get(file.toLowerCase())!;
      if (clash.length > 1) {
        const others = clash.filter((c) => c.item.id !== item.id || c.alias !== alias);
        line(
          "failed",
          file,
          `${item.name} (${item.id}) ${alias} maps to the same file as ${others.map((c) => `${c.item.name} (${c.item.id}) ${c.alias}`).join(", ")} — rename one in the CMS`,
        );
        continue;
      }
      const entry = map.files[file];
      if (value.trim() === "" && !alwaysWritten(item.kind, alias, DOMAIN_ALIASES) && !entry) continue;

      const cmsHash = fingerprint(value);
      const local = existsSync(file) ? await readFile(file, "utf8") : null;
      const localHash = local === null ? null : fingerprint(local);
      const record = () => {
        map.files[file] = { id: item.id, name: item.name, alias, hash: cmsHash };
      };

      if (localHash === cmsHash) {
        record();
        line("same", file);
        continue;
      }
      const localEdits = local !== null && (!entry || localHash !== entry.hash);
      if (localEdits && !opts.force) {
        // Unmapped: record the CMS hash so `diff` shows the file as `local`. Mapped: keep the old hash so a
        // CMS change since the last pull still shows as `both`.
        if (!entry) record();
        line("skipped", file, "has local changes (use --force to overwrite)");
        continue;
      }
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, withNewline(value));
      record();
      line("pulled", file, `${item.name} (${item.id}) ${alias}`);
    }
  }

  map.account = meta.account;
  map.domain = meta.domain;
  map.pulledAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  await writeMap(map);
}
