#!/usr/bin/env node
import { Command } from "commander";
import { getNodes } from "./api.ts";
import { assertIdentity, readIdentity } from "./identity.ts";
import { readMap } from "./map.ts";
import { fail, info, readSiteConfig } from "./output.ts";
import { CmsError, openCmsSession, type CmsSession } from "./session.ts";

/** Open the CMS session, run `fn`, always close; turn known errors into one clean line + exit 1. */
async function withSession<T>(fn: (session: CmsSession) => Promise<T>): Promise<T> {
  let session: CmsSession | undefined;
  try {
    session = await openCmsSession();
    return await fn(session);
  } catch (err) {
    if (err instanceof CmsError || err instanceof Error) fail(err.message);
    throw err;
  } finally {
    session?.close();
  }
}

const program = new Command();
program
  .name("npm run cms --")
  .description(
    "Read and publish CMS snippets, pages, dealer CSS and head HTML through your signed-in CMS tab in the debug Chrome.\n" +
      "Writes happen only with --yes.",
  );

program
  .command("whoami")
  .description("Show the impersonated account, its domains, and which one matches .cssinjector.json")
  .action(async () => {
    const config = readSiteConfig();
    await withSession(async (session) => {
      const id = await readIdentity(session, config.url);
      info("account", id.account);
      for (const d of id.domains) {
        const mark = id.match && d.id === id.match.id ? "  ← matches .cssinjector.json" : "";
        info("domain", `${d.name} (${d.id})${mark}`);
      }
      assertIdentity(id, await readMap());
    });
  });

program
  .command("tree")
  .description("List the matched domain's pages and snippets with their CMS ids")
  .option("--depth <n>", "how many levels to show", "4")
  .action(async (opts: { depth: string }) => {
    const config = readSiteConfig();
    const maxDepth = Math.max(1, Number(opts.depth) || 4);
    await withSession(async (session) => {
      const domain = assertIdentity(await readIdentity(session, config.url), await readMap());
      console.log(`${domain.id} ${domain.name}`);
      const print = async (id: number, depth: number, inSnippets: boolean): Promise<void> => {
        for (const n of await getNodes(session, id)) {
          console.log(`${"  ".repeat(depth)}${n.id} ${n.name}${n.hasChildren ? " +" : ""}`);
          const isSnippets = inSnippets || n.name === "snippets";
          if (n.hasChildren && isSnippets && depth < maxDepth) await print(n.id, depth + 1, true);
        }
      };
      await print(domain.id, 1, false);
    });
  });

await program.parseAsync(process.argv);
