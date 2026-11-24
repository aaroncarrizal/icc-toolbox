# Feature Specification: CMS Sync Tool

**Feature Branch**: `005-cms-sync`

**Created**: 2026-11-24

**Status**: Draft

**Input**: User description: "Add a module to the toolbox to work more efficiently with the CMS, so the agent doesn't need many screenshots and a lot of time to use the CMS by itself (see specs/005-cms-sync/proposal.md). Decisions: reuse the user's CMS sign-in in the debug browser profile; one `cms` command with subcommands; v1 includes the dealer CSS (domain node, CSS tab) and the site head HTML (domain node, Developer tab)."

## Clarifications

### Session 2026-11-24

- Q: Which CMS pages should `pull` and `push` handle besides the snippets? → A: Snippets and the homepage by default, plus any other page on request by name (e.g. `pull page rv-service`).
- Q: What should `push` do with an item that someone else changed in the CMS after your last pull? → A: Refuse that item and show the difference; publish it only after a re-pull or with a force option.
- Q: Should `push` publish right away, or only when an explicit confirmation flag is given? → A: Plain `push` only previews; it writes only with `--yes`.
- Q: After a publish, which rendered pages should the tool check for macro errors? → A: The homepage plus `/contact-us`, plus the named page itself when a page is pushed.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Pull a dealer's CMS content into the repo (Priority: P1)

A developer (or the AI agent working for them) starts a build for a dealer that's already set up. With one command they get every snippet, the homepage body and footer scripts, the dealer CSS and the site head HTML from the CMS into the dealer branch's files. Each file stays linked to the CMS item it came from.

**Why this priority**: Every build starts here. Today it takes a browser session, an export download, a permission prompt and manual file splitting, and it's easy to export the wrong domain.

**Independent Test**: On a dealer branch with an empty `snippets/` folder, run the pull for the site in `.cssinjector.json`. Every snippet, the home page and the CSS appear as files that match what the CMS editor shows, and a map records each file's CMS item.

**Acceptance Scenarios**:

1. **Given** the developer is signed into the CMS and impersonating the dealer, **When** they run the pull, **Then** every snippet under the site's snippets folder is written to its own file (one folder level per CMS folder), the homepage body and footer scripts are written to page files, and the command lists each file it wrote.
2. **Given** an account that holds several domains, **When** the pull runs, **Then** it uses the domain whose name matches the site URL configured for the dealer branch, says so, and doesn't touch the other domains.
3. **Given** a local file that has changed since the last pull, **When** the pull runs without a force option, **Then** that file is left untouched and reported as skipped.
4. **Given** the CMS is impersonating a different dealer than the configured site, **When** the pull runs, **Then** it stops before reading content, names both dealers, and exits with an error.

---

### User Story 2 - Publish local HTML changes to the CMS safely (Priority: P1)

After editing snippets to match a mockup, the developer publishes chosen files to the CMS with one command. Before writing anything, the tool checks that it's writing to the right dealer, domain and item. It keeps a copy of the previous content and confirms that the published page still renders.

**Why this priority**: Publishing is the slowest and riskiest step today: about 30–45 seconds of browser driving per item, a session-wide impersonation that can silently change, and broken macros that only show on the rendered page.

**Independent Test**: Change one snippet file, run `push` without `--yes` (preview, nothing written), then with `--yes`. The CMS item holds the new content, a backup of the old content exists, and the build site's homepage shows the change with no macro rendering errors.

**Acceptance Scenarios**:

1. **Given** edited files mapped to CMS items, **When** the developer runs `push` without `--yes`, **Then** the tool lists each item it would change (name, ID, domain) and a short summary of the difference, and writes nothing.
2. **Given** the same files, **When** the developer runs `push --yes`, **Then** each item's previous content is backed up first, the new content is published, re-read, and confirmed to keep the same number of embedded macros, and the command reports success per item.
3. **Given** a published change that makes the page render a macro error, **When** the publish verifies the rendered page, **Then** it reports the failing item, exits with an error, and tells the developer how to restore the backup.
4. **Given** content with a known pitfall (e.g. an image rotator entry without a numeric asset ID, or a block element inside a link), **When** publish runs, **Then** it refuses that file before writing and explains the problem.
5. **Given** a backup from an earlier publish, **When** the developer runs restore for that item, **Then** the previous content is published back and verified the same way.

---

### User Story 3 - Check where the CMS and the repo differ (Priority: P2)

Before publishing, or when something on the site looks different from the repo, the developer asks which files differ from the CMS and sees the differences.

**Why this priority**: It prevents overwriting edits someone else made in the CMS, and it replaces opening each item in the editor to compare by eye.

**Independent Test**: Edit one item in the CMS editor by hand and one local file. The diff names exactly those two and shows each difference.

**Acceptance Scenarios**:

1. **Given** a pulled site, **When** the developer runs the diff, **Then** the tool lists files that are the same, changed locally, changed in the CMS, or changed in both.
2. **Given** a file whose CMS copy differs only in editor-introduced whitespace, **When** the diff runs, **Then** it's reported as the same.

---

### User Story 4 - Publish the dealer CSS and site head HTML (Priority: P2)

The developer publishes the finished `styles/home.css` to the dealer CSS on the domain item, and the site head HTML (e.g. a web-font link) to the same item, without opening the editor.

**Why this priority**: These are the last two hand-off steps of every build, and today the developer pastes both by hand.

**Independent Test**: Change one CSS rule and publish. The dealer's live stylesheet serves the new rule. Add a font link to the head file and publish, and the homepage loads that font.

**Acceptance Scenarios**:

1. **Given** an edited `styles/home.css`, **When** the developer publishes the CSS, **Then** the domain item's dealer CSS is backed up and replaced, and the tool confirms that the site's published stylesheet contains the new content.
2. **Given** an edited head file, **When** the developer publishes the head HTML, **Then** the domain item's head HTML is backed up and replaced, and the homepage includes it.

---

### User Story 5 - See who and where the tool is working as (Priority: P3)

Before doing anything, the developer or agent checks which dealer the CMS session is impersonating, which domains that dealer has, and whether one matches the dealer branch's configured site.

**Why this priority**: It answers the most common "am I in the right place?" question in one line. Everything else relies on the same check internally.

**Independent Test**: Run it while impersonating the right dealer, then a wrong one. The output differs, and the second run exits with an error.

**Acceptance Scenarios**:

1. **Given** a signed-in session, **When** the developer runs the identity check, **Then** it prints the impersonated dealer, the domains it holds, and which one matches the configured site.
2. **Given** no signed-in session, **When** any command runs, **Then** it stops and tells the developer to sign into the CMS once in the debug browser.

---

### Edge Cases

- **The session expires or is signed out mid-run:** stop at the first failed request, report what was done and what wasn't, and leave no item half-written.
- **Two snippets share a name in different folders:** files keep the folder path, so names never collide.
- **A local file has no map entry (a new snippet):** publish refuses it and explains that the CMS item must be created first. Creating items is out of scope.
- **Someone edited an item in the CMS after the last pull:** `push` refuses that item and shows the difference (FR-008a). A re-pull or the force option is needed to publish it.
- **The CMS item was renamed or moved since the pull:** publish detects the mismatch with the map and refuses until the map is refreshed.
- **Very large content (e.g. a full stylesheet):** handled without truncation.
- **Non-ASCII characters and HTML entities:** they round-trip unchanged between pull and publish.
- **Another injector or browser tab is using the same browser:** the tool works only in its own CMS tab and doesn't navigate or change the dealer site tab.
- **Impersonation changes during a publish run (another tab switches dealer):** the tool rechecks the identity before each item and stops if it changed.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The tool MUST be one command with subcommands (`whoami`, `tree`, `pull`, `diff`, `push`, `restore`, `css`, `head`), each with built-in help, runnable through the toolbox's standard script runner.
- **FR-002**: The tool MUST use the developer's existing CMS sign-in in the toolbox's dedicated debug browser profile, and MUST NOT ask for, store or log passwords, cookies or tokens.
- **FR-003**: The tool MUST interact only with its own CMS page in that browser and MUST NOT attach to the browser as a whole or to other tabs.
- **FR-004**: Before reading or writing content, every subcommand MUST confirm that the impersonated dealer and domain match the dealer branch's configured site. On a mismatch it MUST exit with an error naming both. It MUST NOT switch impersonation itself.
- **FR-005**: `pull` MUST export all snippets (keeping the folder structure), the homepage body and footer scripts, the dealer CSS and the site head HTML to the repo's conventional locations, and MUST write a map from each file to its CMS item (ID, name, field).
- **FR-005a**: `pull` and `push` MUST also accept any other page of the configured domain by name (e.g. `pull page rv-service`), writing its body and footer scripts to `snippets/pages/<name>.html` and `snippets/pages/<name>-footer-scripts.html`. Pages other than the homepage are never included unless named.
- **FR-006**: `pull` MUST NOT overwrite a local file that changed since the last pull unless a force option is given. Skipped files MUST be reported.
- **FR-007**: `diff` MUST classify each mapped file as unchanged, changed locally, changed in the CMS, or changed in both, ignoring whitespace differences the editor introduces.
- **FR-008**: `push` (and `restore`, `css push`, `head push`) MUST only preview by default: list every item and change it would make, and write nothing. They MUST write only when the explicit confirmation flag `--yes` is given.
- **FR-008a**: Before writing, `push` MUST compare each item's current CMS content with the fingerprint from the last pull. If the item changed in the CMS since then, `push` MUST refuse that item, show the difference, and continue with the others. It may publish it only after a re-pull or with an explicit force option. Refused items make the run exit with `1`.
- **FR-009**: Before writing an item, `push` MUST save a timestamped backup of the item's current content in a git-ignored folder.
- **FR-010**: After writing, `push` MUST re-read the item and confirm the embedded macro count didn't change unexpectedly. It MUST then fetch the rendered homepage and `/contact-us` (the page the blog borrows its header and footer from), plus the pushed page itself when a page is pushed, and fail if any of them shows a macro rendering error. Any failure MUST give a non-zero exit code and restore instructions.
- **FR-011**: `push` MUST refuse, before writing, content with known CMS pitfalls: image rotator entries without a numeric asset ID, and block-level elements inside links.
- **FR-012**: `restore` MUST publish a chosen backup (default: the most recent) back to its item, with the same checks as `push`.
- **FR-013**: `css push` MUST publish `styles/home.css` to the domain item's dealer CSS and confirm the site's published dealer stylesheet serves the new content. `head push` MUST do the same for the site head HTML. Both follow the backup and preview rules of `push`.
- **FR-014**: Every subcommand MUST print one line per item processed and a final summary, keep plain-text output (no screenshots), and exit with `1` on any failure, else `0`.
- **FR-015**: `tree` MUST list the configured domain's pages and snippets with their CMS IDs, so an agent or developer can find an item without opening the editor.
- **FR-016**: The toolbox documentation (AGENTS.md, README) and the `start-build` skill MUST be updated to use the tool for the pull and publish steps.

### Key Entities

- **CMS item**: a page, snippet, or the domain item. It has an ID, a name, a parent folder and named content fields (snippet markup, footer scripts, page body, dealer CSS, head HTML).
- **Site map file**: the record linking each local file to one CMS item and field, plus the content fingerprint from the last pull. It's used to detect local and remote changes.
- **Backup**: a timestamped copy of one item field's content taken right before a publish. It names the item, field and time.
- **Session identity**: the impersonated dealer, its domains, and the domain matched to the dealer branch's configured site.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Pulling a full dealer site (about 20 snippets, the homepage, CSS and head) takes under 1 minute and one command. Before this tool it took over 30 minutes with the browser.
- **SC-002**: Publishing one edited snippet, verification included, takes under 15 seconds. Before, it was about 45 seconds of browser driving per item, plus manual checks.
- **SC-003**: A full build's CMS steps (pull, publish about 12 items, publish CSS and head) need zero screenshots.
- **SC-004**: 100% of publishes to the wrong dealer, domain or item are blocked before anything is written.
- **SC-005**: Every publish leaves a backup that `restore` can bring back on the first try.
- **SC-006**: Content round-trips (pull, then publish unchanged) without any change in the CMS. The diff reports "unchanged" for every file.

## Assumptions

- The developer signs into the CMS once in the toolbox's debug browser profile, and the sign-in persists between runs.
- The CMS keeps the structure seen on current builds: one account root, one or more domain items, a `snippets` folder under each domain, and snippet, page and domain fields as observed (snippet markup, footer scripts, page body; dealer CSS on the domain item's CSS tab; head HTML on its Developer tab).
- Snippet and page files keep the layout used by existing dealer branches (`snippets/<folder>/<name>.html`, `snippets/pages/home.html`, `styles/home.css`). The head HTML gets a new file, `snippets/site/head.html`.
- Creating, renaming or deleting CMS items, uploading media and running across many dealers at once are out of scope for v1.
- The developer, not the tool, decides which dealer to impersonate.
- Publishing the dealer CSS regenerates the site's public stylesheet without a separate manual step. This is to be confirmed during planning; if it's false, `css push` reports the extra step.
