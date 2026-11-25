/** Block-level tags the CMS editor moves out of a link, breaking the markup. */
const BLOCK_IN_LINK = /<(div|p|h[1-6]|ul|ol|li|section|table|form)\b/i;

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/** Known CMS pitfalls, checked before any write (FR-011). Returns one reason per finding; empty = OK. */
export function lintForPush(html: string): string[] {
  const reasons: string[] = [];

  for (const m of html.matchAll(/<\?UMBRACO_MACRO\b[^>]*macroAlias="ImageRotator"[^>]*>/g)) {
    const images = /\bImages="([^"]*)"/.exec(m[0]);
    if (!images) continue;
    const at = `line ${lineOf(html, m.index)}`;
    let list: unknown;
    try {
      list = JSON.parse(decodeEntities(images[1]!));
    } catch {
      reasons.push(`ImageRotator at ${at}: Images is not valid JSON`);
      continue;
    }
    if (!Array.isArray(list)) continue;
    list.forEach((img, i) => {
      const id = (img as { assetId?: unknown } | null)?.assetId;
      if (typeof id !== "number") {
        reasons.push(`ImageRotator at ${at}: image ${i + 1} has assetId ${JSON.stringify(id ?? null)}, must be a number`);
      }
    });
  }

  for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const block = BLOCK_IN_LINK.exec(m[1]!);
    if (block) reasons.push(`<${block[1]}> inside a link at line ${lineOf(html, m.index)} (the CMS editor moves it out)`);
  }
  return reasons;
}

export function macroCount(html: string): number {
  return (html.match(/UMBRACO_MACRO/g) ?? []).length;
}
