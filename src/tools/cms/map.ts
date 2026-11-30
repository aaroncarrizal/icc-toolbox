import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const MAP_PATH = "snippets/.cms-map.json";

export type ItemKind = "snippet" | "page" | "domain";
export type SyncState = "unchanged" | "local" | "remote" | "both" | "unmapped";

export interface MapEntry {
  id: number;
  name: string;
  alias: string;
  hash: string;
}

export interface SiteMap {
  version: 1;
  account: string;
  domain: { id: number; name: string };
  pulledAt: string;
  files: Record<string, MapEntry>;
}

/** CRLF→LF, trim trailing whitespace per line, collapse blank-line runs, trim the ends (research §6). */
export function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function fingerprint(text: string): string {
  return "sha256:" + createHash("sha256").update(normalize(text)).digest("hex");
}

export async function readMap(): Promise<SiteMap | null> {
  if (!existsSync(MAP_PATH)) return null;
  return JSON.parse(await readFile(MAP_PATH, "utf8")) as SiteMap;
}

export async function writeMap(map: SiteMap): Promise<void> {
  const sorted: Record<string, MapEntry> = {};
  for (const k of Object.keys(map.files).sort()) sorted[k] = map.files[k]!;
  await mkdir(dirname(MAP_PATH), { recursive: true });
  await writeFile(MAP_PATH, JSON.stringify({ ...map, files: sorted }, null, 2) + "\n");
}

export interface DomainAliases {
  css: string;
  head: string;
}

/** The Website node aliases confirmed by the T002 spike (research §4). */
export const DOMAIN_ALIASES: DomainAliases = { css: "defaultSiteStylesheet", head: "pageHeadHtml" };

/**
 * Local path for one (item, alias), per data-model.md FieldTarget.
 * Returns null for aliases the tool doesn't sync.
 */
export function fileFor(kind: ItemKind, folder: string[], name: string, alias: string, domain: DomainAliases): string | null {
  if (kind === "snippet") {
    const base = ["snippets", ...folder, name].join("/");
    if (alias === "content") return `${base}.html`;
    if (alias === "pageFooterScripts") return `${base}-footer-scripts.html`;
    return null;
  }
  if (kind === "page") {
    if (alias === "bodyContent") return `snippets/pages/${name}.html`;
    if (alias === "pageFooterScripts") return `snippets/pages/${name}-footer-scripts.html`;
    return null;
  }
  if (alias === domain.css) return "styles/home.css";
  if (alias === domain.head) return "snippets/site/head.html";
  return null;
}

/** Aliases that are written even when empty (the main body of each kind). */
export function alwaysWritten(kind: ItemKind, alias: string, domain: DomainAliases): boolean {
  if (kind === "snippet") return alias === "content";
  if (kind === "page") return alias === "bodyContent";
  return alias === domain.css || alias === domain.head;
}

export function syncState(localHash: string | null, cmsHash: string | null, mapHash: string | null): SyncState {
  if (mapHash === null) return "unmapped";
  const local = localHash !== null && localHash !== mapHash;
  const remote = cmsHash !== null && cmsHash !== mapHash;
  if (local && remote) return localHash === cmsHash ? "unchanged" : "both";
  if (local) return "local";
  if (remote) return "remote";
  return "unchanged";
}
