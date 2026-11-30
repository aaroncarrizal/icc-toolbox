---

description: "Task list for the CMS sync tool"
---

# Tasks: CMS Sync Tool

**Input**: Design documents from `/specs/005-cms-sync/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/cli.md, quickstart.md

**Tests**: No automated tests requested (project convention). Validation is `npm run typecheck` plus the [quickstart.md](quickstart.md) scenarios against the Kehoe RV build site (`kehoe-rv` branch, `kehoerv.builds.interactrv.com`). Restore anything a write scenario changes before finishing.

**Safety for every task that writes to the CMS** (constitution v1.3.0): only through `npm run cms … --yes`, and only after the user approves in the conversation.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5, see spec.md)

---

## Phase 1: Setup

- [x] T001 Add script `"cms": "node src/tools/cms/index.ts"` to `package.json`, right after `img:compress`, and create folder `src/tools/cms/`
- [x] T002 **Spike (no code merged):** with the user signed into the CMS in the debug Chrome and the user's OK, open the CMS tab, enable the CDP `Network` domain, do one manual **Save and publish** on the `social-icons` snippet without changing its content, and record the request (URL, method, headers including any XSRF token and its cookie name, body format and the `action` value for publish) and the response shape in `specs/005-cms-sync/research.md` §3. In the same session, `GetById` the domain node (Kehoe: 529126) and record the exact aliases of the default CSS (CSS tab) and head HTML (Developer tab) in research.md §4. Then decide between **replay** and **editor fallback** and write the decision at the top of §3.

---

## Phase 2: Foundational (blocking for every story)

- [x] T003 `git mv src/tools/css-injector/cdp.ts src/shared/cdp.ts` and update the imports in `src/tools/css-injector/{index,chrome,injector,dbg,css-cli,console-log}.ts` to `../../shared/cdp.ts` (whichever of those import it)
- [x] T004 In `src/shared/cdp.ts`, make `pickSitePage()`'s "first http(s) tab" fallback skip tabs whose host ends in `interactcp.com`, so `dbg`/`css` never act on the CMS tab (research §1, FR-003)
- [x] T005 Run `npm run typecheck`, then smoke-test `npm run dev` (Ready line), `npm run css -- list`, `npm run dbg -- box body` and `npm run clamp -- 24` (quickstart #15). Commit as `refactor: move CDP client to src/shared for reuse by cms tool`
- [x] T006 [P] Create `src/tools/cms/session.ts`:
  - `openCmsSession()`: find a page target whose URL starts with `https://www.interactcp.com/manage` via `listPages()`; if none, `PUT ${CDP_HTTP}/json/new?https://www.interactcp.com/manage/Site` (no `Target.*`); connect with `Cdp.connect(wsUrlFor(target))`; navigate to `/manage/Site` if needed and wait (≤ 15 s) for the Umbraco iframe.
  - `iframeFetch(cdp, path, init?)`: run `fetch` inside `document.querySelector('iframe').contentWindow` through a **self-contained** `cdp.evaluate` function and return `{status, text}`.
  - Exit 1 with `not signed in — open the CMS tab in the debug Chrome and sign in once` when the page redirects to a login form or a request returns 401.
- [x] T007 [P] Create `src/tools/cms/api.ts`:
  - `parseUmbraco(text)` strips the `)]}',` prefix and `JSON.parse`s.
  - `getNodes(session, id)` wraps `GET /rebraco/ContentTree/GetNodes?id=<id>&application=content` and returns `{id, name, hasChildren}[]`.
  - `getItem(session, id)` wraps `GET /rebraco/Content/GetById?id=<id>` and returns `{id, name, fields: Record<alias,string>}`, flattening `tabs[].properties[]`.
  - `rootId(session)` reads the account root from the iframe hash on first load (research §2).
- [x] T008 Create the identity helpers in `src/tools/cms/identity.ts` (separate file to avoid a session↔api import cycle):
  - `readIdentity(session, siteUrl)` returns `{account, domains: {id,name}[], match}`: the account from the CMS header text `<user> | <Dealer>`, the domains = `getNodes(rootId)`, and the match = the domain whose name equals the host of `siteUrl` without `www.` (research §5).
  - `assertIdentity(identity, map?)` exits 1 naming both values when there's no match, or when `map.account`/`map.domain.id` differ (FR-004).
- [x] T009 [P] Create `src/tools/cms/map.ts`:
  - `normalize(text)`: CRLF→LF, trim trailing whitespace per line, collapse runs of blank lines, trim the ends.
  - `fingerprint(text)` = `"sha256:" + hex` of the normalized text (`node:crypto`).
  - `readMap()`/`writeMap()` for `snippets/.cms-map.json`, with the exact shape in data-model.md SiteMap (`version: 1`, `account`, `domain {id,name}`, `pulledAt`, `files{path:{id,name,alias,hash}}`).
  - `fileFor(kind, path, name, alias)` follows the FieldTarget table in data-model.md verbatim: snippet `content` → `snippets/<path>/<name>.html` (top level `snippets/<name>.html`); snippet `pageFooterScripts` (only when non-empty) → `…/<name>-footer-scripts.html`; page `bodyContent` → `snippets/pages/<name>.html`; page `pageFooterScripts` (non-empty) → `snippets/pages/<name>-footer-scripts.html`; domain CSS → `styles/home.css`; domain head → `snippets/site/head.html`.
  - `syncState(localHash, cmsHash, mapHash)` returns `unchanged|local|remote|both|unmapped` per the SyncState table.
- [x] T010 Create `src/tools/cms/index.ts` with `commander`:
  - a top-level description and `--help`;
  - a small reader for `.cssinjector.json` in `src/tools/cms/index.ts` that returns only `url`, `username` and `password`. Don't import `src/tools/css-injector/config.ts`: constitution I forbids cross-tool imports.
  - shared output helpers `line(status, item, detail)` → `[cms] <status padded>  <item>  <detail>` and `summary(counts)`; `process.exitCode = 1` on any failure.
- [x] T011 Run `npm run typecheck`; commit as `feat: add cms tool skeleton (session, api, map)`

**Checkpoint**: the CMS tab can be opened and read from Node; the map helpers exist.

---

## Phase 3: User Story 5 - See who and where the tool is working as (Priority: P3, built first because every other story calls it)

**Goal:** `whoami` and `tree` answer "am I in the right account and domain?"

**Independent Test:** quickstart #1 and #2.

- [x] T012 [US5] Add `whoami` to `src/tools/cms/index.ts`: print `account`, then each domain with `(id)` and `← matches .cssinjector.json` on the match, using the exact format in contracts/cli.md; exit 1 when there's no match or no sign-in
- [x] T013 [US5] Add `tree [--depth <n>]` (default 4) to `src/tools/cms/index.ts`: walk `getNodes` from the matched domain id and print indented `id name`, recursing only into `snippets` and its folders plus the domain's direct children (FR-015)
- [x] T014 [US5] Run quickstart #1 and #2 on Kehoe RV, then commit as `feat: add cms whoami and tree`

---

## Phase 4: User Story 1 - Pull a dealer's CMS content into the repo (Priority: P1) 🎯 MVP

**Goal:** one command exports snippets, the homepage, the CSS and the head HTML, with a map.

**Independent Test:** quickstart #3, #5, #6.

- [x] T015 [US1] Create `src/tools/cms/pull.ts`:
  - `collectItems(session, domainId, pages: string[])`: walk the `snippets` folder recursively, building each snippet's folder `path`; add the `home` page, plus any named pages found among the domain's children (refuse unknown names with `failed  page <name>  not found`); add the domain item with its CSS and head aliases from research §4.
  - Return `{kind, id, name, path, fields}` with only the aliases listed in data-model FieldTarget.
- [x] T016 [US1] Implement `pull` in `src/tools/cms/pull.ts`: for each (item, alias) with a non-empty value (always for `content`/`bodyContent`/CSS/head), compute the file with `fileFor`, decide with `syncState` (overwrite `unchanged`/`remote`/new; `skipped` for `local`/`both` unless `--force`, FR-006), write the file (create folders), print `pulled|skipped|same`, then write the map with `account`, `domain`, `pulledAt` and updated hashes, never removing entries for files that still exist
- [x] T017 [US1] Wire `pull [--force]` and `pull page <name…> [--force]` in `src/tools/cms/index.ts`; `assertIdentity` before reading (FR-004)
- [x] T018 [US1] Run quickstart #3 (scratch branch from `kehoe-rv` with `snippets/` removed, timed: < 60 s, SC-001), #5 and #6; confirm the written files match the committed Kehoe snippets byte for byte after `normalize`; commit as `feat: add cms pull`

**Checkpoint**: MVP. Builds can start from `npm run cms -- pull`.

---

## Phase 5: User Story 3 - Check where the CMS and the repo differ (Priority: P2)

**Goal:** see local versus CMS changes without opening the editor.

**Independent Test:** quickstart #4, plus a manual CMS edit showing as `remote`.

- [x] T019 [US3] Create `src/tools/cms/diff.ts`: for each mapped file (or the given files), read local text and the CMS field (`getItem`), compute both fingerprints, and print `same|local|remote|both|unmapped` via `syncState`; with `--show`, print a minimal unified line diff (an LCS-free simple diff: changed lines with `-`/`+` and line numbers) for files that aren't `same`
- [x] T020 [US3] Wire `diff [file…] [--show]` in `src/tools/cms/index.ts`; run quickstart #4 (every file `same`, SC-006) and the hand-edit check; commit as `feat: add cms diff`

---

## Phase 6: User Story 2 - Publish local HTML changes to the CMS safely (Priority: P1)

**Goal:** a preview by default, and a verified, backed-up publish with `--yes`.

**Independent Test:** quickstart #7–#11.

- [x] T021 [P] [US2] Create `src/tools/cms/lint.ts` with `lintForPush(html)`, returning a list of reasons (FR-011):
  - every `"assetId"` inside an `ImageRotator` macro's `Images="…"` attribute (decode `&quot;`) must be a number (`null` broke the rotator, research §7);
  - no `<(div|p|h[1-6]|ul|ol|li|section|table|form)\b` between an `<a\b[^>]*>` and its `</a>`.
- [x] T022 [P] [US2] Create `src/tools/cms/backup.ts`: `writeBackup(id, alias, text)` → `debug/cms-backup/<id>-<alias>-<YYYYMMDDTHHmmssZ>.html` (raw value, no header, folder created); `newestBackup(id, alias?)`; `listBackups(id)`
- [x] T023 [US2] Add `saveField(session, item, alias, text)` to `src/tools/cms/api.ts`, implementing the T002 decision (**replay**, research §3):
  - **replay (chosen):** from a fresh `GetById`, POST `/rebraco/Content/PostSave` from inside the iframe as `multipart/form-data` with one part `contentItem` = `{id, name, contentTypeAlias, parentId, templateAlias (from `_umb_template`), action: "publish", properties: [every non-`_umb_` alias as {id: 0, alias, value}]}`, changing only `alias`. No XSRF header is needed. Success = `notifications[].header === "Content published"`. For a `Website` item, first fill `defaultSiteStylesheet`/`siteStylesheet` from `CodeMirror/GetFileContents` (`default.css`/`client.css`) and refuse if either fetch fails (wipe risk, research §4);
  - **fallback (not built unless replay breaks):** one self-contained `cdp.evaluate` that sets the hash to `#/content/content/edit/<id>`, waits ≤ 20 s for `input[name="headerName"]` to equal `item.name` and for exactly one initialized TinyMCE editor attached to the document whose id starts with `<alias>_`, then `setContent`, fires `change`, calls `save()`, clicks the visible "Save and publish" button and waits for the success notification.
- [x] T024 [US2] Create `src/tools/cms/verify.ts`:
  - `verifyItem(session, id, alias, pushed)`: re-read, require equal normalized fingerprints and an equal `UMBRACO_MACRO` count, otherwise return the reason.
  - `verifyRender(siteUrl, auth, extraPaths)`: GET `<origin>/?nocache=<rand>`, `<origin>/contact-us?nocache=<rand>` and any extra paths, sending Basic Auth **only** to that origin, and fail on `An error occurred while rendering the macro` (FR-010).
- [x] T025 [US2] Create `src/tools/cms/push.ts` with `pushFiles(files, {yes, force, pages})`, per file in this order (data-model state transitions):
  - resolve the map entry (`refused … unmapped` → "create the item in the CMS, then `cms pull`");
  - `assertIdentity` again (identity rechecked before each write);
  - `lintForPush` → `refused`;
  - `syncState` → `refused` for `remote`/`both` unless `--force`, showing the diff (FR-008a);
  - without `--yes`: print `would-push  <file>  <name> (<id>) <alias>  +N/-M lines` and continue (FR-008);
  - with `--yes`: `writeBackup` → `saveField` → `verifyItem` → `verifyRender` (plus `/<name>` for pages) → update that file's map hash → `pushed`.
  - On any failure: `failed  <file>  <reason>  (restore: npm run cms -- restore <id> --yes)` and exit code 1.
- [x] T026 [US2] Add `restore <id> [backupFile] [--yes]` in `src/tools/cms/push.ts`: pick the newest backup (or the given file), then go through the same preview, `--yes`, backup-of-current, save and verify steps; update the map hash for the file mapped to that id (FR-012)
- [x] T027 [US2] Wire `push <file…>`, `push page <name…>` and `restore` in `src/tools/cms/index.ts` with `--yes` and `--force`
- [x] T028 [US2] **With the user's approval:** run quickstart #7–#11 on **RV Roof and Repair** (`rvroofok.builds.interactrv.com`, branch `rv-roof-and-repair`; NOT Kehoe, which is in QA) from a scratch worktree, leaving the site exactly as before using `snippets/social-icons.html` and a test rotator copy (time #8: < 15 s, SC-002), restoring every change at the end. Commit as `feat: add cms push and restore with backups and verification`

**Checkpoint**: builds can publish HTML with one safe command.

---

## Phase 7: User Story 4 - Publish the dealer CSS and site head HTML (Priority: P2)

**Goal:** the last hand-off steps (CSS and fonts) without the editor.

**Independent Test:** quickstart #12, #13.

- [x] T029 [US4] Add `verifyPublicCss(domainId, dealerFolder, pushed)` to `src/tools/cms/verify.ts`: poll `https://assets.interactcp.com/<dealer>/css/<domainId>_default.css?nocache=<rand>` (no auth) every 3 s for up to **60 s** (30 s was too tight in testing: the origin file took ~30 s to update) until its normalized fingerprint equals the pushed one. Otherwise fail with "published, but the public stylesheet hasn't refreshed yet" (FR-013, last assumption). Read `<dealer>` from the homepage's `_default.css` link href.
- [x] T030 [US4] Wire `css pull|push` and `head pull|push` in `src/tools/cms/index.ts`, reusing `pull.ts`/`push.ts` with the domain item's CSS or head alias only (`defaultSiteStylesheet` / `pageHeadHtml`, research §4). The CSS is read with `GetFileContents?suffix=default.css`, never from `GetById` (which returns `""`), and both pushes rely on T023's Website-node stylesheet fill so the other stylesheet is never wiped. `verifyItem` for CSS compares `GetFileContents`, not `GetById`. `css push` adds `verifyPublicCss`; `head push` adds a check that the homepage's `<head>` contains the pushed head content (normalized).
- [x] T031 [US4] **With the user's approval:** run quickstart #12 and #13, restoring both. Commit as `feat: add cms css and head pull/push`

---

## Phase 8: Polish & Cross-Cutting

- [x] T032 [P] Update `AGENTS.md`:
  - add `npm run cms -- <command>` to the Commands table and `src/tools/cms/` to the Toolbox Layout and Architecture trees (with `src/shared/cdp.ts`);
  - add a "CMS Sync (`npm run cms`)" section summarizing contracts/cli.md and the v1.3.0 rule (writes only with `--yes`, after user approval);
  - change Fix Priority item 2's "this tool never edits the CMS itself" to "outside `npm run cms`, nothing edits the CMS".
- [x] T033 [P] Update `README.md`: add a "CMS sync" section under Tools with the one-time sign-in step and the command table from contracts/cli.md
- [x] T034 [P] Update `.claude/skills/start-build/SKILL.md`: replace step 1 (browser export) with `npm run cms -- whoami` + `pull`, and step 6 (editor publish) with `push` (preview, then ask, then `--yes`) and `css push`/`head push`. Keep the browser method only as a fallback note.
- [x] T035 [P] In `.claude/skills/content-migration/SKILL.md`, `.claude/skills/custom-forms/SKILL.md` and `.claude/skills/kenect-reviews/SKILL.md`, change "This tool never edits the CMS" to "Nothing edits the CMS outside `npm run cms`, and that needs the user's approval"
- [x] T036 Run `npm run typecheck`, `npm run cms -- --help`, every subcommand's `--help`, and quickstart #15 once more; commit as `docs: document cms tool in AGENTS.md, README and skills`

---

## Dependencies & Execution Order

```
T001 → T002 (spike decides T023) → T003–T005 (shared CDP) → T006–T011 (skeleton)
     → US5 (T012–T014) → US1 (T015–T018) → US3 (T019–T020)
                                         → US2 (T021–T028) → US4 (T029–T031) → Polish (T032–T036)
```

- US5 comes first even though it's P3: `assertIdentity` and the matched domain id are used by every other story.
- US1 (pull) must exist before US2, US3 and US4: they all rely on the map it writes.
- US3 (diff) and US2 (push) only share `syncState`, so they can be built in either order after US1.
- US4 reuses US2's push pipeline.

## Parallel Opportunities

- **Phase 2:** T006 (session), T007 (api) and T009 (map) are separate files. T008 and T010 follow.
- **US2:** T021 (lint) and T022 (backup) in parallel, then T023–T027 in order.
- **Polish:** T032–T035 are separate files.

## Implementation Strategy

1. **MVP = Phases 1–4** (setup, foundation, `whoami`/`tree`, `pull`). That's read-only, needs no approval, and already removes the slowest browser step. Ship it and use it on the next build.
2. **Then US3 + US2** (diff, push, restore): the big time saver (SC-002, SC-003), done behind `--yes`.
3. **Then US4** (CSS and head) and the docs. After that, `start-build` runs end to end with no screenshots in its CMS steps.
