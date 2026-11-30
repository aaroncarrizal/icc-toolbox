import { readFileSync, existsSync } from "node:fs";

export interface SiteConfig {
  url: string;
  username: string;
  password: string;
}

/** Only the three fields the cms tool needs; read directly so cms doesn't import css-injector (constitution I). */
export function readSiteConfig(): SiteConfig {
  if (!existsSync(".cssinjector.json")) {
    throw new Error(".cssinjector.json not found — run the cms tool from a dealer branch's repo root");
  }
  const raw = JSON.parse(readFileSync(".cssinjector.json", "utf8")) as Partial<SiteConfig>;
  if (!raw.url) throw new Error('.cssinjector.json has no "url"');
  return { url: raw.url, username: raw.username ?? "", password: raw.password ?? "" };
}

const counts = new Map<string, number>();

/** One output line per item: `[cms] <status>  <item>  <detail>`. */
export function line(status: string, item: string, detail = ""): void {
  counts.set(status, (counts.get(status) ?? 0) + 1);
  if (status === "failed" || status === "refused") process.exitCode = 1;
  const text = `[cms] ${status.padEnd(10)} ${item}${detail ? "  " + detail : ""}`;
  (status === "failed" || status === "refused" ? console.error : console.log)(text);
}

export function info(label: string, value: string): void {
  console.log(`[cms] ${label.padEnd(10)} ${value}`);
}

export function summary(): void {
  if (counts.size === 0) return;
  const parts = [...counts.entries()].map(([k, v]) => `${v} ${k}`);
  console.log(`[cms] ${parts.join(", ")}`);
}

export function fail(message: string): never {
  console.error(`[cms] error      ${message}`);
  process.exit(1);
}
