# Research: CMS Sync Tool

Findings and decisions for the unknowns in [plan.md](plan.md). Facts marked **(observed)** were checked on the Kehoe RV account on 2026-11-24. Facts marked **(spike)** must be confirmed by task T001 before the code that depends on them is written.

## 1. How the tool reaches the CMS

**Decision:** Reuse the injector's debug Chrome (port 9222, profile `.chrome-profile/`). The tool finds or opens one tab at `https://www.interactcp.com/manage/Site` and connects to **that tab's own page websocket** with the existing `Cdp` class. Every CMS request runs as `fetch` inside the Umbraco iframe (`document.querySelector('iframe').contentWindow`), so it carries the user's session cookie.

**Rationale:**
- Constitution III requires page-level CDP only.
- The session stays in the browser, so FR-002 (no credentials in Node) holds.
- Same-origin iframe access from the top frame works **(observed)**.
- A missing tab is opened with `PUT /json/new?<url>` (the HTTP endpoint `getOrCreatePage` already uses), not `Target.createTarget`.

**Alternatives considered:**
- Copying cookies into Node `fetch`: credential handling, rejected by FR-002.
- The user's everyday browser through the extension: not scriptable from the toolbox, and it's the slow path we're replacing.
- A browser-level connection: forbidden.

**Consequence:** `pickSitePage()` falls back to "first http(s) tab" when the dealer tab is missing. The fallback must skip `interactcp.com` tabs, so `dbg`/`css` never act on the CMS tab (FR-003 and the edge case "another tab in the same browser").

## 2. Reading content (observed)

| Need | Request | Shape |
|---|---|---|
| Children | `GET /rebraco/ContentTree/GetNodes?id=<id>&application=content` | Array of `{id, name, hasChildren, …}` |
| Item | `GET /rebraco/Content/GetById?id=<id>` | Body prefixed with `)]}',`, then `{id, name, path, tabs:[{label, properties:[{alias, value, editor}]}]}` |
| Account root | `GetNodes?id=-1` → the first node is the account root **(observed 2026-11-25)** | The root's children are the domain nodes |

Field aliases observed:
- Snippets: `content` (TinyMCE), `pageFooterScripts`, `conditions`
- Pages: `bodyContent`, `pageFooterScripts`, `bodyClass`, `pageHeadHtml`

The domain node's aliases are unknown, see §4.

## 3. Writing content (spike)

Calling Angular's `contentResource.getById` from outside Angular returned `status 0`, and a raw `treeResource` promise never resolved without a digest **(observed)**. The editor flow does work **(observed)**: hash to `#/content/content/edit/<id>`, wait for one attached and initialized TinyMCE editor whose id starts with `<alias>_`, `setContent`, `save()`, click the visible **Save and publish** button.

**Decision:** T001 records one manual **Save and publish** with the CDP `Network` domain on the CMS tab (`Network.requestWillBeSent` plus the response).
- **Primary:** if it's a replayable request (expected: `POST /rebraco/Content/PostSave`, multipart with a `contentItem` JSON part, `action=publish`, header `X-UMB-XSRF-TOKEN` from the `UMB-XSRF-TOKEN` cookie), the tool replays it from the iframe with the item it just read, changing only the target property.
- **Fallback:** drive the editor flow above inside **one** `cdp.evaluate` per item, with its own wait loop (≤ 20 s timeout), so there are no agent round-trips.

**Rationale:**
- Replay is fastest (SC-002: < 15 s per item, including verification) and doesn't depend on UI timing.
- The fallback is already proven, so the feature isn't blocked on the spike.

**Alternatives considered:** Angular `$http`/`contentResource` through the injector. Rejected: it fails outside a digest, and the hacks are brittle.

## 4. Dealer CSS and head HTML (spike)

The maintainer confirmed both live on the **domain node** (e.g. `kehoerv.builds.interactrv.com`, id 529126): the CSS on its **CSS** tab, the head HTML on its **Developer** tab.

**Decision:** T001 also reads that node with `GetById` and records the exact aliases. Expected: one CSS alias each for the default and client stylesheets, and a head-HTML alias such as `pageHeadHtml`/`headHtml`. `css push` writes only the default-CSS alias (the client CSS stays out of scope). The public URL `assets.interactcp.com/<dealer>/css/<domainId>_default.css` is derived from the domain id, matching `529126_default.css` **(observed)**.

**Verification (FR-013):** after publishing, fetch the public stylesheet with a cache-busting query and compare it with the pushed content after normalizing whitespace. If it hasn't updated within 30 s, report "published, but the public stylesheet hasn't refreshed yet" and exit 1. That covers the open assumption.

## 5. Identity and the domain match

**Decision:** Read the impersonated dealer from the CMS header (`/manage/Site` shows `<user> | <Dealer>`; the `/manage` page has `#ddlAsAccount`). The domain is the account root child whose name equals the host of `.cssinjector.json`'s `url`, ignoring `www.`. Recheck before each write (edge case: impersonation changes mid-run).

**Rationale:** Matching by host is exact. The two-domain Kehoe account (`kehoerv.builds…` and `kehoerv-2.builds…`) proves name matching is needed **(observed)**.

## 6. Change detection (FR-006, FR-007, FR-008a)

**Decision:**
- Fingerprint = SHA-256 of normalized content. Normalization: CRLF → LF, trim trailing whitespace per line, collapse runs of blank lines, trim the ends. That absorbs TinyMCE's whitespace edits without hiding real changes.
- The map stores the fingerprint from the last pull or push for each file.
- Local changed = file fingerprint ≠ map. Remote changed = CMS fingerprint ≠ map.

**Alternatives considered:**
- Raw byte compare: TinyMCE reformats.
- Parsing HTML into a DOM for comparison: needs a dependency, and it's overkill.

## 7. Verification after a write (FR-010, FR-011)

- **Re-read:** `GetById` again. The `UMBRACO_MACRO` count must equal the pushed content's count, and the normalized fingerprints must match. A mismatch means TinyMCE rewrote the markup; it's reported with a diff, not treated as success.
- **Render check:** fetch the homepage and `/contact-us` (and the pushed page, for `push page`) from Node with a `nocache` query, using Basic Auth from `.cssinjector.json` **only for that origin**. Fail on `An error occurred while rendering the macro`.
- **Pre-write lint (FR-011):**
  - `ImageRotator` `Images` JSON: every `assetId` must be a number, because `null` broke the whole rotator **(observed)**.
  - A block element (`div|p|h[1-6]|ul|ol|li|section|table|form`) between `<a …>` and its `</a>` is an error.
  - Both checks are regex-based on the HTML string.

## 8. CLI and files

- **CLI framework:** `commander` (already a dependency, and `dev` uses it) for nested subcommands and automatic `--help`.
- **Map:** `snippets/.cms-map.json`, committed on the dealer branch. It holds IDs and fingerprints, no secrets.
- **Backups:** `debug/cms-backup/<itemId>-<alias>-<UTC timestamp>.html`. `debug/` is already gitignored. Kept indefinitely; the user deletes them.
- **Files for pages:** `snippets/pages/<name>.html` and `snippets/pages/<name>-footer-scripts.html`.
- **Files for the domain node:** `styles/home.css` (CSS) and `snippets/site/head.html` (head HTML).

## 9. Testing

The project convention is no automated suite (see `003-image-compress`). Validation is `npm run typecheck` plus the [quickstart.md](quickstart.md) scenarios against a real build site. The pure helpers (normalize/fingerprint, lint, map diff) are small and get covered by quickstart scenarios rather than a new test runner (constitution V).

## 10. Constitution conflict

The constitution's "Dealer-Site Work Constraints" say *"HTML changes are previewed … and handed to the user; the toolbox never edits the CMS directly"*, and three skills repeat it. This feature edits the CMS on purpose.

**Decision:** Amend the constitution (MINOR) before implementation, through `/speckit-constitution`, in a separate `docs:` commit. The new rule: *"The toolbox edits the CMS only through `npm run cms`, which requires the explicit confirmation flag `--yes`, backs up before writing and verifies after. Agents MUST get the user's approval in the conversation before running a write."* Update the three skills' "never edits the CMS" lines to say "doesn't edit the CMS outside `npm run cms`".
