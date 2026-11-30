import { getItem, readField, SITE_FILE_ALIASES } from "./api.ts";
import { macroCount } from "./lint.ts";
import { fingerprint, normalize } from "./map.ts";
import type { SiteConfig } from "./output.ts";
import type { CmsSession } from "./session.ts";

const MACRO_ERROR = "An error occurred while rendering the macro";

export interface ItemRef {
  id: number;
  name: string;
  isDomain: boolean;
}

/** Re-read the field and compare with what was pushed (FR-010). Returns the reason, or null when it matches. */
export async function verifyItem(session: CmsSession, item: ItemRef, alias: string, pushed: string): Promise<string | null> {
  const now = await readField(session, item, alias);
  if (macroCount(now) !== macroCount(pushed)) {
    return `macro count changed: pushed ${macroCount(pushed)}, CMS has ${macroCount(now)}`;
  }
  if (fingerprint(now) !== fingerprint(pushed)) return "the CMS saved different content than was pushed";
  return null;
}

/**
 * Every field of the item except `alias`, with a Website node's stylesheets read from their files. Taken before
 * and after a save so a write that touched anything else (e.g. emptied a stylesheet) is caught at once.
 */
export async function snapshotOthers(session: CmsSession, item: ItemRef, alias: string): Promise<Record<string, string>> {
  const fields = { ...(await getItem(session, item.id)).fields };
  if (item.isDomain) {
    for (const a of Object.keys(SITE_FILE_ALIASES)) fields[a] = await readField(session, item, a);
  }
  delete fields[alias];
  return fields;
}

export function compareOthers(before: Record<string, string>, after: Record<string, string>): string | null {
  const changed = Object.keys(before).filter((k) => fingerprint(before[k] ?? "") !== fingerprint(after[k] ?? ""));
  return changed.length ? `other fields changed too: ${changed.join(", ")} (check the backups)` : null;
}

function authHeaders(config: SiteConfig): Record<string, string> {
  if (!config.username && !config.password) return {};
  return { Authorization: "Basic " + Buffer.from(`${config.username}:${config.password}`).toString("base64") };
}

function bust(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}nocache=${Date.now()}`;
}

/** The rendered homepage, Basic Auth sent only to the site's own origin. */
async function fetchHome(config: SiteConfig): Promise<string> {
  const res = await fetch(bust(new URL(config.url).origin + "/"), {
    headers: authHeaders(config),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`homepage returned ${res.status}`);
  return res.text();
}

/**
 * Fetch the rendered homepage, /contact-us and any extra paths, and fail on a macro rendering error (FR-010).
 * Basic Auth is sent only to the site's own origin; redirects to another origin drop it (fetch spec).
 * A new build may not have /contact-us yet, so a 404 there is skipped; the homepage and a pushed page must load.
 */
export async function verifyRender(config: SiteConfig, extraPaths: string[] = []): Promise<string | null> {
  const origin = new URL(config.url).origin;
  for (const path of ["/", "/contact-us", ...extraPaths]) {
    let res: Response;
    try {
      res = await fetch(bust(`${origin}${path}`), { headers: authHeaders(config), signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      return `${path} could not be fetched (${(err as Error).message})`;
    }
    if (res.status === 404 && path === "/contact-us") continue;
    if (!res.ok) return `${path} returned ${res.status}`;
    if ((await res.text()).includes(MACRO_ERROR)) return `${path} shows "${MACRO_ERROR}"`;
  }
  return null;
}

/**
 * Poll the public `<domainId>_default.css` (its URL taken from the homepage's own link) every 3 s for up to
 * 60 s until it serves the pushed CSS (FR-013). No auth: it's a public CDN file. The origin file took
 * ~30 s to update after a publish in testing (CloudFront, max-age=300), so 30 s was too tight.
 */
export async function verifyPublicCss(config: SiteConfig, domainId: number, pushed: string): Promise<string | null> {
  let href: string | undefined;
  try {
    const html = await fetchHome(config);
    const re = new RegExp(`href=["']([^"']*/${domainId}_default\\.css[^"']*)["']`, "i");
    href = re.exec(html)?.[1];
  } catch (err) {
    return `couldn't read the homepage to find the stylesheet (${(err as Error).message})`;
  }
  if (!href) return `the homepage doesn't link ${domainId}_default.css`;
  const url = new URL(href.replace(/&amp;/g, "&"), config.url).toString();
  const want = fingerprint(pushed);
  const deadline = Date.now() + 60_000;
  while (true) {
    try {
      const res = await fetch(bust(url), { signal: AbortSignal.timeout(15_000) });
      if (res.ok && fingerprint(await res.text()) === want) return null;
    } catch {
      /* retry until the deadline */
    }
    if (Date.now() >= deadline) return "published, but the public stylesheet hasn't refreshed yet (checked for 60 s; the CMS has the new CSS, the CDN usually catches up within a few minutes)";
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/**
 * The homepage `<head>` must contain every pushed head line (FR-013). Lines with `[#…]` shortcodes are
 * skipped: the CMS expands them when it renders. Whitespace is collapsed before comparing.
 */
export async function verifyHead(config: SiteConfig, pushed: string): Promise<string | null> {
  let head: string;
  try {
    const html = await fetchHome(config);
    head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? "";
  } catch (err) {
    return `couldn't read the homepage (${(err as Error).message})`;
  }
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  const inHead = flat(head);
  const missing = normalize(pushed)
    .split("\n")
    .map(flat)
    .filter((l) => l && !l.includes("[#") && !inHead.includes(l));
  if (missing.length) return `${missing.length} head line(s) not in the homepage <head>, e.g. ${missing[0]!.slice(0, 80)}`;
  return null;
}
