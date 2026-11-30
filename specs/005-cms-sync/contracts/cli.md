# CLI Contract: `npm run cms`

One script, `"cms": "node src/tools/cms/index.ts"`, with subcommands. Every command:

- reads `.cssinjector.json` (`url`, `username`, `password`) from the repo root;
- needs the injector's debug Chrome running on port 9222, signed into the CMS once;
- prints one line per item, then a summary line;
- exits `0` on success and `1` on any failure, refusal or identity mismatch;
- writes nothing to the CMS unless `--yes` is given.

Output line format (aligned like `img:compress`):

```
[cms] <status>  <file or item>  <detail>
```

Statuses: `pulled`, `skipped`, `same`, `local`, `remote`, `both`, `would-push`, `pushed`, `refused`, `failed`, `restored`.

## `cms whoami`

```
[cms] account  Kehoe RV
[cms] domain   kehoerv.builds.interactrv.com (529126)  ← matches .cssinjector.json
[cms] domain   kehoerv-2.builds.interactrv.com (447485)
```

Exits `1` with `not signed in — open the CMS tab in the debug Chrome and sign in once` or `no domain matches <host>`.

## `cms tree [--depth <n>]`

The matched domain's pages and snippet folders with IDs, indented. Default depth: 4.

## `cms pull [--force]`
## `cms pull page <name…> [--force]`

- Without `page`: every snippet, the `home` page, the domain CSS and the head HTML.
- With `page`: only the named pages (FR-005a).
- Writes files and updates `snippets/.cms-map.json`.
- Files in state `local`/`both` are `skipped` unless `--force`.

## `cms diff [file…]`

The state of every mapped file (or the files given): `same | local | remote | both | unmapped`. Add `--show` to print a unified diff for files that aren't `same`.

## `cms push <file…> [--yes] [--force]`
## `cms push page <name…> [--yes] [--force]`

**Without `--yes` (preview):** for each file, print `would-push`, then the item name, ID and alias, plus a short `+N/-M lines` summary. Nothing is written.

**With `--yes`, per file:**
1. Recheck identity.
2. Lint (FR-011) → `refused` on a finding.
3. State check → `refused` for `remote`/`both` unless `--force`.
4. Write the backup.
5. Write.
6. Re-read and compare the macro count.
7. Render-check the homepage and `/contact-us` (plus the page itself, for `push page`).
8. Update the map.

On failure: `failed  <file>  <reason>  (restore: npm run cms -- restore <id> --yes)`.

`unmapped` files are `refused` with "create the item in the CMS, then `cms pull`".

## `cms restore <id> [backupFile] [--yes]`

Pushes the newest backup for `<id>` (or the given file) back, with the same preview, `--yes`, verify and map rules as `push`.

## `cms css pull | cms css push [--yes] [--force]`

`styles/home.css` ↔ the domain node's default CSS. `push` also waits up to 30 s for `…/css/<domainId>_default.css` to serve the new content.

## `cms head pull | cms head push [--yes] [--force]`

`snippets/site/head.html` ↔ the domain node's head HTML. `push` render-checks the homepage and confirms the head content appears in it.
