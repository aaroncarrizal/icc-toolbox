import { getNodes, rootNode, type TreeNode } from "./api.ts";
import { CmsError, type CmsSession } from "./session.ts";
import type { SiteMap } from "./map.ts";

export interface Identity {
  account: string;
  rootId: number;
  domains: TreeNode[];
  match: TreeNode | undefined;
  host: string;
}

export function bareHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** The impersonated dealer, read from the /manage page's impersonation dropdown. */
async function readAccount(session: CmsSession): Promise<string> {
  const name = await session.cdp.evaluate(async () => {
    const res = await fetch("/manage", { credentials: "include" });
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const sel = doc.querySelector("#ddlAsAccount") as HTMLSelectElement | null;
    if (!sel) return "";
    const opt = sel.querySelector("option[selected]") ?? sel.options[sel.selectedIndex];
    return opt ? (opt.textContent ?? "").trim() : "";
  });
  return String(name);
}

export async function readIdentity(session: CmsSession, siteUrl: string): Promise<Identity> {
  const root = await rootNode(session);
  const [account, domains] = await Promise.all([readAccount(session), getNodes(session, root.id)]);
  const host = bareHost(siteUrl);
  const match = domains.find((d) => d.name.replace(/^www\./, "").toLowerCase() === host);
  return { account: account || root.name, rootId: root.id, domains, match, host };
}

/** Exit-worthy mismatch checks (FR-004). Returns the matched domain. */
export function assertIdentity(id: Identity, map?: SiteMap | null): TreeNode {
  if (!id.match) {
    throw new CmsError(
      `no domain in "${id.account}" matches ${id.host} (has: ${id.domains.map((d) => d.name).join(", ")})`,
    );
  }
  if (map && map.account !== id.account) {
    throw new CmsError(`CMS is impersonating "${id.account}", but this branch was pulled from "${map.account}"`);
  }
  if (map && map.domain.id !== id.match.id) {
    throw new CmsError(`domain ${id.match.name} (${id.match.id}) differs from the map's ${map.domain.name} (${map.domain.id})`);
  }
  return id.match;
}
