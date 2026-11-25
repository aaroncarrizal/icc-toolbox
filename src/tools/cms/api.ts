import { CmsError, iframeFetch, type CmsSession } from "./session.ts";

export interface TreeNode {
  id: number;
  name: string;
  hasChildren: boolean;
}

export interface CmsItem {
  id: number;
  name: string;
  contentTypeAlias: string;
  parentId: number;
  /** The `_umb_template` value, sent back as `templateAlias` on save (research §3). */
  templateAlias: string;
  /** Every editable (non-`_umb_`) property, as a string. */
  fields: Record<string, string>;
}

/** Umbraco prefixes JSON with `)]}',` to block JSON hijacking. */
export function parseUmbraco<T = unknown>(text: string): T {
  return JSON.parse(text.replace(/^\)\]\}',\s*/, "")) as T;
}

async function getJson<T>(session: CmsSession, path: string): Promise<T> {
  const res = await iframeFetch(session, path);
  if (res.status !== 200) throw new CmsError(`GET ${path.split("?")[0]} returned ${res.status}`);
  return parseUmbraco<T>(res.text);
}

export async function getNodes(session: CmsSession, id: number): Promise<TreeNode[]> {
  const raw = await getJson<Array<{ id: number | string; name: string; hasChildren: boolean }>>(
    session,
    `/rebraco/ContentTree/GetNodes?id=${id}&application=content`,
  );
  return raw.map((n) => ({ id: Number(n.id), name: n.name, hasChildren: !!n.hasChildren }));
}

export async function getItem(session: CmsSession, id: number): Promise<CmsItem> {
  const raw = await getJson<{
    id: number;
    name: string;
    contentTypeAlias: string;
    parentId: number;
    tabs: Array<{ properties: Array<{ alias: string; value: unknown }> }>;
  }>(session, `/rebraco/Content/GetById?id=${id}`);
  const fields: Record<string, string> = {};
  let templateAlias = "";
  for (const tab of raw.tabs ?? []) {
    for (const p of tab.properties ?? []) {
      const value = typeof p.value === "string" ? p.value : p.value == null ? "" : JSON.stringify(p.value);
      if (p.alias === "_umb_template") templateAlias = value;
      if (p.alias.startsWith("_umb_")) continue;
      fields[p.alias] = value;
    }
  }
  return {
    id: Number(raw.id),
    name: raw.name,
    contentTypeAlias: raw.contentTypeAlias,
    parentId: Number(raw.parentId),
    templateAlias,
    fields,
  };
}

/** The account root: the content tree's top node (id -1 is Umbraco's virtual root). */
export async function rootNode(session: CmsSession): Promise<TreeNode> {
  const top = await getNodes(session, -1);
  if (top.length === 0) throw new CmsError("the content tree is empty");
  return top[0]!;
}

/** Children of a node, recursing into every node that has children (depth-first, name order kept). */
export async function walk(
  session: CmsSession,
  id: number,
  visit: (node: TreeNode, parents: string[]) => boolean,
  parents: string[] = [],
): Promise<void> {
  for (const node of await getNodes(session, id)) {
    const descend = visit(node, parents);
    if (descend && node.hasChildren) await walk(session, node.id, visit, [...parents, node.name]);
  }
}

/**
 * A Website node's CodeMirror-backed stylesheet (`default.css` / `client.css`). These live in files, not in
 * the node: GetById returns "" for them (research §4). The response body is raw CSS, not JSON.
 */
export async function getSiteFile(
  session: CmsSession,
  domain: { id: number; name: string },
  suffix: "default.css" | "client.css",
): Promise<string> {
  const path =
    `/rebraco/CodeMirror/GetFileContents?websiteNodeId=${domain.id}` +
    `&domain=${encodeURIComponent(domain.name)}&suffix=${suffix}`;
  const res = await iframeFetch(session, path);
  if (res.status !== 200) throw new CmsError(`reading ${suffix} returned ${res.status}`);
  return res.text;
}

/** Map over `items` with at most `limit` calls in flight; results keep input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
