import { CmsError, iframeFetch, type CmsSession } from "./session.ts";

export interface TreeNode {
  id: number;
  name: string;
  hasChildren: boolean;
}

export interface CmsItem {
  id: number;
  name: string;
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
    tabs: Array<{ properties: Array<{ alias: string; value: unknown }> }>;
  }>(session, `/rebraco/Content/GetById?id=${id}`);
  const fields: Record<string, string> = {};
  for (const tab of raw.tabs ?? []) {
    for (const p of tab.properties ?? []) {
      if (p.alias.startsWith("_umb_")) continue;
      fields[p.alias] = typeof p.value === "string" ? p.value : p.value == null ? "" : JSON.stringify(p.value);
    }
  }
  return { id: Number(raw.id), name: raw.name, fields };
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
