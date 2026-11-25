import { CDP_HTTP, Cdp, isChromeUp, listPages, wsUrlFor, type PageTarget } from "../../shared/cdp.ts";

export const CMS_ORIGIN = "https://www.interactcp.com";
const CMS_SITE_URL = `${CMS_ORIGIN}/manage/Site`;

export interface CmsSession {
  cdp: Cdp;
  close(): void;
}

export class CmsError extends Error {}

const NOT_SIGNED_IN = "not signed in — open the CMS tab in the debug Chrome and sign in once";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function findOrOpenCmsTab(): Promise<PageTarget> {
  const existing = (await listPages()).find((p) => p.url.startsWith(`${CMS_ORIGIN}/manage`));
  if (existing) return existing;
  const res = await fetch(`${CDP_HTTP}/json/new?${CMS_SITE_URL}`, { method: "PUT" });
  if (!res.ok) throw new CmsError(`could not open a CMS tab (${res.status})`);
  return (await res.json()) as PageTarget;
}

/** Connect to the CMS tab's own page websocket (never the browser websocket) and wait for the Umbraco iframe. */
export async function openCmsSession(): Promise<CmsSession> {
  if (!(await isChromeUp())) {
    throw new CmsError(`Chrome is not reachable at ${CDP_HTTP}. Start it with \`npm run dev\`.`);
  }
  const target = await findOrOpenCmsTab();
  const cdp = await Cdp.connect(wsUrlFor(target));
  const session: CmsSession = { cdp, close: () => cdp.close() };

  const where = await cdp.evaluate(() => location.href);
  if (!String(where).startsWith("https://www.interactcp.com/manage/Site")) {
    await cdp.send("Page.navigate", { url: CMS_SITE_URL });
    await sleep(1500);
  }

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const state = await cdp.evaluate(() => {
      const login = !!document.querySelector('input[type="password"]');
      const frame = document.querySelector("iframe") as HTMLIFrameElement | null;
      let ready = false;
      try {
        ready = !!(frame && frame.contentWindow && frame.contentWindow.location.pathname.startsWith("/rebraco"));
      } catch {
        ready = false;
      }
      return { login, ready, href: location.href };
    });
    if (state.login || !String(state.href).includes("/manage")) {
      session.close();
      throw new CmsError(NOT_SIGNED_IN);
    }
    if (state.ready) return session;
    await sleep(500);
  }
  session.close();
  throw new CmsError("the CMS editor did not load within 15 s");
}

export interface FetchResult {
  status: number;
  text: string;
}

/** fetch() run inside the Umbraco iframe, so it carries the user's CMS session. */
export async function iframeFetch(
  session: CmsSession,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<FetchResult> {
  const res = await session.cdp.evaluate(
    async (p: string, i: { method?: string; headers?: Record<string, string>; body?: string }) => {
      const frame = document.querySelector("iframe") as HTMLIFrameElement | null;
      const w = (frame && frame.contentWindow) || window;
      const r = await w.fetch(p, { credentials: "include", ...i });
      return { status: r.status, text: await r.text() };
    },
    path,
    init,
  );
  if (res.status === 401 || res.status === 403) throw new CmsError(NOT_SIGNED_IN);
  return res;
}

/** fetch() run in the top /manage page (outside the iframe), e.g. for the impersonation dropdown. */
export async function pageFetch(session: CmsSession, path: string): Promise<FetchResult> {
  return session.cdp.evaluate(async (p: string) => {
    const r = await fetch(p, { credentials: "include" });
    return { status: r.status, text: await r.text() };
  }, path);
}
