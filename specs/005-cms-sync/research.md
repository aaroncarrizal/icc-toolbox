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

## 3. Writing content (spike done 2026-11-25)

**Decision: replay.** The T002 spike captured one **Save and publish** on `social-icons` (529198, Kehoe RV, content unchanged) with CDP `Network` on the CMS tab. The request is plain and replayable from the iframe with `fetch` **(observed)**:

- `POST /rebraco/Content/PostSave` → `200 application/json`, body prefixed `)]}',` like every Umbraco JSON response.
- `Content-Type: multipart/form-data`, one part only: `contentItem`, a JSON string.
- **No XSRF header was sent** (no `X-UMB-XSRF-TOKEN`), only the browser's session cookies. `credentials: "include"` from the iframe is enough.
- `contentItem` shape:
  ```json
  { "id": 529198, "name": "social-icons", "contentTypeAlias": "Snippet - Standard",
    "parentId": 529182, "templateAlias": "Snippet", "action": "publish",
    "properties": [ { "id": 0, "alias": "content", "value": "…" },
                    { "id": 0, "alias": "conditions", "value": "" },
                    { "id": 0, "alias": "pageFooterScripts", "value": "" } ] }
  ```
  Every editable property is sent (all non-`_umb_` aliases from `GetById`), each with `"id": 0`. `name`, `contentTypeAlias`, `parentId` and `templateAlias` come from `GetById` (`templateAlias` = the `_umb_template` property's value).
- Response: the full saved item (same shape as `GetById`) with `notifications: [{"header":"Content published","message":"and visible at the website","type":3}]` and `published: true`. `updateDate` is `0001-01-01T00:00:00` in both `GetById` and the response, so **it can't be used for remote-change detection**. Use the content fingerprint (§6).
- A publish ⇒ check `notifications[].header === "Content published"` (type 3); anything else (or a non-empty `ModelState`) is a failure.

**Rules for the replay:**
- Build `properties` from a fresh `GetById` taken right before the write, and change only the target alias. Never post a property list from the map or from memory.
- Snippet and page bodies are the `content` alias (`Umbraco.TinyMCEv3`).

**Fallback (kept, not needed now):** the editor flow inside one `cdp.evaluate` per item. Hash to `#/content/content/edit/<id>`, TinyMCE `setContent` on the editor whose id starts with `<alias>_`, then click the visible **Save and publish** button (`button.umb-button__button.btn-success`, `ng-click="action(model)"`). Calling Angular's `contentResource` from outside fails with `status 0` **(observed)**.

**Rationale:** replay is fast (SC-002), doesn't depend on UI timing, and was proven end to end with an unchanged-content round trip.

## 4. Dealer CSS and head HTML (spike done 2026-11-25)

Both live on the **Website** node (Kehoe: `kehoerv.builds.interactrv.com`, 529126, `contentTypeAlias: "Website"`, `templateAlias: "irvText"`) **(observed)**:

| Tab | Alias | Editor | Notes |
|---|---|---|---|
| Developer | `pageHeadHtml` | `Umbraco.TextboxMultiple` | Stored in the node; `GetById` returns it (2,419 chars on Kehoe). |
| CSS | `defaultSiteStylesheet` ("Default Site Stylesheet") | `Interact.CodeMirrorEditor`, config `filePath: "default.css"` | **Not stored in the node.** `GetById` returns `""`. |
| Advanced | `siteStylesheet` ("Site Stylesheet") | `Interact.CodeMirrorEditor`, config `filePath: "client.css"` | Same as above. Out of scope. |

**How the CSS is read:** the CodeMirror editor loads the file with
`GET /rebraco/CodeMirror/GetFileContents?websiteNodeId=<id>&domain=<domain name>&suffix=default.css` (or `client.css`). The response body is the raw CSS text, not JSON **(observed: 86,954 chars on Kehoe, identical to `styles/home.css` on the `kehoe-rv` branch)**.

**How the CSS is written:** there is no separate save endpoint. The editor puts the file contents into the property value, and the normal `PostSave` of the Website node writes the file server-side (the controller's own comment: "umbraco is setting the value to "" after saving"). So `css push` = a `PostSave` of the domain node with `defaultSiteStylesheet` set to the new CSS.

**⚠ Wipe risk:** a domain-node replay built naively from `GetById` would post `""` for **both** stylesheet aliases, which could empty the live `default.css` and `client.css`. Any `PostSave` of a Website node (`css push`, `head push`) **must** first fill `defaultSiteStylesheet` and `siteStylesheet` from `GetFileContents` (then override only the target), and must refuse to post if either fetch fails. The backup taken before the write must include both files.

**Other sensitive fields on the Website node:** `formsPdfUserPassword` (`Interact.PasswordField`) comes back as a `~!~…~!~` masked or encoded value. The editor posts back whatever `GetById` returned, so the replay does too: never log it, never write it into backups that might be committed, and don't change it.

**Verification (FR-013):** after a CSS publish, `GetFileContents?suffix=default.css` must equal the pushed CSS (normalized). Then fetch the public `assets.interactcp.com/<dealer>/css/<domainId>_default.css` with a cache-busting query. If it hasn't updated within **60 s**, report "published, but the public stylesheet hasn't refreshed yet" and exit 1, without a restore hint (the CMS already has the new CSS). For head HTML, re-`GetById` and compare `pageHeadHtml`, then check that every pushed head line without a `[#…]` shortcode is in the homepage `<head>` (shortcodes are expanded when the page renders).

**Observed in the T031 live test (rvroofok, 2026-11-30):** the public file is served by CloudFront with `max-age=300`. A cache-busted fetch misses the cache, but the origin file took ~28 s and >30 s to update after two publishes, so the wait is 60 s; visitors without a cache-buster can see the old CSS for up to 5 more minutes. A Website-node save left every other field (90 of 91, both stylesheet files included) unchanged; `push` checks this itself after every write (`snapshotOthers`), and keeps safety copies of the stylesheet it isn't changing in `debug/cms-backup/safety/`, where `restore`'s "newest backup" never picks them.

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
