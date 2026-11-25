import { getItem, getSiteFile } from "./api.ts";
import { macroCount } from "./lint.ts";
import { DOMAIN_ALIASES, fingerprint } from "./map.ts";
import type { SiteConfig } from "./output.ts";
import type { CmsSession } from "./session.ts";

const MACRO_ERROR = "An error occurred while rendering the macro";

/** Re-read the field and compare with what was pushed (FR-010). Returns the reason, or null when it matches. */
export async function verifyItem(
  session: CmsSession,
  item: { id: number; name: string; isDomain: boolean },
  alias: string,
  pushed: string,
): Promise<string | null> {
  const now =
    item.isDomain && alias === DOMAIN_ALIASES.css
      ? await getSiteFile(session, { id: item.id, name: item.name }, "default.css")
      : ((await getItem(session, item.id)).fields[alias] ?? "");
  if (macroCount(now) !== macroCount(pushed)) {
    return `macro count changed: pushed ${macroCount(pushed)}, CMS has ${macroCount(now)}`;
  }
  if (fingerprint(now) !== fingerprint(pushed)) return "the CMS saved different content than was pushed";
  return null;
}

/**
 * Fetch the rendered homepage, /contact-us and any extra paths, and fail on a macro rendering error (FR-010).
 * Basic Auth is sent only to the site's own origin; redirects to another origin drop it (fetch spec).
 */
export async function verifyRender(config: SiteConfig, extraPaths: string[] = []): Promise<string | null> {
  const origin = new URL(config.url).origin;
  const headers: Record<string, string> = {};
  if (config.username || config.password) {
    headers.Authorization = "Basic " + Buffer.from(`${config.username}:${config.password}`).toString("base64");
  }
  for (const path of ["/", "/contact-us", ...extraPaths]) {
    const url = `${origin}${path}${path.includes("?") ? "&" : "?"}nocache=${Date.now()}`;
    let res: Response;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      return `${path} could not be fetched (${(err as Error).message})`;
    }
    if (!res.ok) return `${path} returned ${res.status}`;
    if ((await res.text()).includes(MACRO_ERROR)) return `${path} shows "${MACRO_ERROR}"`;
  }
  return null;
}
