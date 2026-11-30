#!/usr/bin/env node
import { Command } from "commander";
import { getNodes } from "./api.ts";
import { diff } from "./diff.ts";
import { assertIdentity, readIdentity } from "./identity.ts";
import { readMap } from "./map.ts";
import { fail, info, readSiteConfig, summary } from "./output.ts";
import { collectItems, domainItem, pull } from "./pull.ts";
import { pushFiles, requireMap, restore } from "./push.ts";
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
      // The agency account (not impersonating anyone) lists every dealer as a "domain": don't print them all.
      if (id.domains.length > 15 && !id.match) {
        fail(`"${id.account}" has ${id.domains.length} sites — not impersonating a dealer? Switch to the dealer that owns ${id.host}`);
      }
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

program
  .command("pull")
  .description(
    "Write every snippet, the home page, the dealer CSS and the head HTML to files (or, with `page <name…>`, only those pages)",
  )
  .argument("[page...]", "`page <name…>` to pull only those pages")
  .option("--force", "overwrite files that have local changes")
  .action(async (args: string[], opts: { force?: boolean }) => {
    let pages: string[] | null = null;
    if (args.length > 0) {
      if (args[0] !== "page" || args.length < 2) fail("usage: pull [--force]  or  pull page <name…> [--force]");
      pages = args.slice(1);
    }
    const config = readSiteConfig();
    await withSession(async (session) => {
      const id = await readIdentity(session, config.url);
      const domain = assertIdentity(id, await readMap());
      const items = await collectItems(session, domain, pages);
      await pull(items, { account: id.account, domain: { id: domain.id, name: domain.name } }, { force: !!opts.force });
      summary();
    });
  });

program
  .command("diff")
  .description("Show which files differ from the CMS: same | local | remote | both | unmapped")
  .argument("[file...]", "files to check (default: every mapped file)")
  .option("--show", "print the changed lines for files that aren't `same`")
  .action(async (files: string[], opts: { show?: boolean }) => {
    const config = readSiteConfig();
    const map = await readMap();
    if (!map) fail("no snippets/.cms-map.json yet — run `npm run cms -- pull` first");
    await withSession(async (session) => {
      assertIdentity(await readIdentity(session, config.url), map);
      await diff(session, map, files, { show: !!opts.show });
      summary();
    });
  });

program
  .command("push")
  .description("Preview (default) or, with --yes, back up, publish and verify local files in the CMS")
  .argument("<file...>", "mapped files, or `page <name…>` for snippets/pages/<name>.html")
  .option("--yes", "actually publish (without it, nothing is written)")
  .option("--force", "publish even if the CMS changed since the last pull")
  .action(async (args: string[], opts: { yes?: boolean; force?: boolean }) => {
    let files = args;
    if (args[0] === "page") {
      if (args.length < 2) fail("usage: push page <name…> [--yes] [--force]");
      files = args.slice(1).map((n) => `snippets/pages/${n}.html`);
    }
    const config = readSiteConfig();
    await withSession(async (session) => {
      const map = await requireMap();
      assertIdentity(await readIdentity(session, config.url), map);
      await pushFiles(session, config, map, files, { yes: !!opts.yes, force: !!opts.force });
      summary();
    });
  });

program
  .command("restore")
  .description(
    "Publish a backup from debug/cms-backup/ (default: the newest for <id>) back to its item.\n" +
      "Restore itself backs up what it replaces, so running it twice undoes the first restore.",
  )
  .argument("<id>", "CMS item id")
  .argument("[backupFile]", "a specific backup file")
  .option("--alias <alias>", "which field's backups to use (needed for the domain node, e.g. defaultSiteStylesheet)")
  .option("--yes", "actually publish (without it, nothing is written)")
  .option("--force", "restore even if the backup fails the pre-publish lint")
  .action(
    async (id: string, backupFile: string | undefined, opts: { alias?: string; yes?: boolean; force?: boolean }) => {
      if (!/^\d+$/.test(id)) fail(`"${id}" is not a CMS id`);
      const config = readSiteConfig();
      await withSession(async (session) => {
        const map = await requireMap();
        assertIdentity(await readIdentity(session, config.url), map);
        await restore(session, config, map, Number(id), backupFile, {
          yes: !!opts.yes,
          force: !!opts.force,
          alias: opts.alias,
        });
        summary();
      });
    },
  );

/** `css` → styles/home.css ↔ the dealer default.css; `head` → snippets/site/head.html ↔ the site head HTML. */
for (const which of ["css", "head"] as const) {
  const file = which === "css" ? "styles/home.css" : "snippets/site/head.html";
  const what = which === "css" ? "the dealer stylesheet (default.css)" : "the site head HTML";
  program
    .command(which)
    .description(`Pull or publish ${what} ↔ ${file}`)
    .argument("<action>", "pull | push")
    .option("--yes", "push: actually publish (without it, nothing is written)")
    .option("--force", "pull: overwrite local changes; push: publish even if the CMS changed since the last pull")
    .action(async (action: string, opts: { yes?: boolean; force?: boolean }) => {
      if (action !== "pull" && action !== "push") fail(`usage: ${which} pull | ${which} push [--yes] [--force]`);
      const config = readSiteConfig();
      await withSession(async (session) => {
        const id = await readIdentity(session, config.url);
        const map = await readMap();
        const domain = assertIdentity(id, map);
        if (action === "pull") {
          const item = await domainItem(session, domain, [which]);
          await pull([item], { account: id.account, domain: { id: domain.id, name: domain.name } }, { force: !!opts.force });
        } else {
          if (!map?.files[file]) fail(`${file} isn't mapped yet — run \`npm run cms -- ${which} pull\` first`);
          await pushFiles(session, config, map, [file], { yes: !!opts.yes, force: !!opts.force, domain: true });
        }
        summary();
      });
    });
}

await program.parseAsync(process.argv);
