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
  /** Every editable (non-`_umb_`) property, as a string (for comparing and writing files). */
  fields: Record<string, string>;
  /** The same properties exactly as GetById returned them (objects, numbers, null): what a save sends back. */
  raw: Record<string, unknown>;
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
  const values: Record<string, unknown> = {};
  let templateAlias = "";
  for (const tab of raw.tabs ?? []) {
    for (const p of tab.properties ?? []) {
      const value = typeof p.value === "string" ? p.value : p.value == null ? "" : JSON.stringify(p.value);
      if (p.alias === "_umb_template") templateAlias = value;
      if (p.alias.startsWith("_umb_")) continue;
      fields[p.alias] = value;
      values[p.alias] = p.value;
    }
  }
  return {
    id: Number(raw.id),
    name: raw.name,
    contentTypeAlias: raw.contentTypeAlias,
    parentId: Number(raw.parentId),
    templateAlias,
    fields,
    raw: values,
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

export interface SaveResult {
  /** The item as the CMS saved it (same field shape as getItem). */
  saved: CmsItem;
}

/**
 * Publish one field of one item by replaying the editor's own save (research §3): a fresh GetById, every
 * editable property sent back unchanged except `alias`, POSTed from inside the CMS iframe.
 *
 * A Website node's stylesheets are files, and GetById returns "" for them: posting that back could wipe
 * the live CSS. So for a Website node both are filled from GetFileContents first, and the save is refused
 * if either can't be read (research §4).
 */
export async function saveField(session: CmsSession, id: number, alias: string, text: string): Promise<SaveResult> {
  const item = await getItem(session, id);
  if (!(alias in item.fields)) throw new CmsError(`${item.name} (${id}) has no field "${alias}"`);
  // Every untouched property goes back exactly as GetById returned it (objects stay objects, null stays null).
  const fields: Record<string, unknown> = { ...item.raw };
  if (item.contentTypeAlias === "Website") {
    const domain = { id: item.id, name: item.name };
    const [def, client] = await Promise.all([
      getSiteFile(session, domain, "default.css"),
      getSiteFile(session, domain, "client.css"),
    ]);
    if ("defaultSiteStylesheet" in fields) fields.defaultSiteStylesheet = def;
    if ("siteStylesheet" in fields) fields.siteStylesheet = client;
  }
  fields[alias] = text;

  const contentItem = {
    id: item.id,
    properties: Object.entries(fields).map(([a, value]) => ({ id: 0, alias: a, value })),
    name: item.name,
    contentTypeAlias: item.contentTypeAlias,
    parentId: item.parentId,
    action: "publish",
    templateAlias: item.templateAlias,
  };
  const res = await session.cdp.evaluate(async (json: string) => {
    const frame = document.querySelector("iframe") as HTMLIFrameElement | null;
    const w = (frame && frame.contentWindow) || window;
    const body = new FormData();
    body.append("contentItem", json);
    const r = await w.fetch("/rebraco/Content/PostSave", { method: "POST", body, credentials: "include" });
    return { status: r.status, text: await r.text() };
  }, JSON.stringify(contentItem));
  if (res.status === 401 || res.status === 403) throw new CmsError("not signed in — sign in to the CMS tab again");
  let parsed: {
    notifications?: Array<{ header?: string; message?: string }>;
    ModelState?: Record<string, unknown>;
    Message?: string;
  };
  try {
    parsed = parseUmbraco(res.text);
  } catch {
    throw new CmsError(`save returned ${res.status} with a non-JSON body`);
  }
  const notes = parsed.notifications ?? [];
  if (res.status !== 200 || !notes.some((n) => n.header === "Content published")) {
    const why = notes.map((n) => [n.header, n.message].filter(Boolean).join(": ")).join("; ") || parsed.Message || "";
    const model = parsed.ModelState && Object.keys(parsed.ModelState).length ? ` ${JSON.stringify(parsed.ModelState)}` : "";
    throw new CmsError(`save returned ${res.status}${why ? ` (${why})` : ""}${model}`);
  }
  return { saved: await getItem(session, id) };
}

/** The two Website-node aliases whose values live in CodeMirror files, not in the node (research §4). */
export const SITE_FILE_ALIASES: Record<string, "default.css" | "client.css"> = {
  defaultSiteStylesheet: "default.css",
  siteStylesheet: "client.css",
};

/** The current value of one field, reading a Website node's stylesheets from their files. */
export async function readField(
  session: CmsSession,
  item: { id: number; name: string; isDomain: boolean },
  alias: string,
): Promise<string> {
  const file = item.isDomain ? SITE_FILE_ALIASES[alias] : undefined;
  if (file) return getSiteFile(session, { id: item.id, name: item.name }, file);
  return (await getItem(session, item.id)).fields[alias] ?? "";
}
