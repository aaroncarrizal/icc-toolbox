# AGENTS.md

This file provides context for AI agents working on icc-toolbox (formerly CSS Injector). Install steps and the human-facing guide (daily workflow, every command, troubleshooting, Windows/PowerShell notes) are in [README.md](README.md); keep both in sync when a command or rule changes.

## Project Overview

icc-toolbox is a single npm package holding several small CLI tools that speed up the ICC dealer-site dev cycle. Each tool lives in its own folder under `src/tools/` (see **Toolbox Layout** below). Current tools:

| Tool | Folder | Commands |
|---|---|---|
| CSS injector + debug CLI | `src/tools/css-injector/` | `dev`, `css`, `dbg`, `build`, `start` |
| px unit converters | `src/tools/units/` | `clamp`, `vw`, `vh` |
| Image format converter | `src/tools/image-convert/` | `img:png` |
| Image compressor | `src/tools/image-compress/` | `img:compress` |
| CMS sync | `src/tools/cms/` | `cms` |

The main tool, the CSS injector, launches the system's Google Chrome with a dedicated debugging profile, injects local CSS files into a target site's page at document start (before the page's own content paints, so there's no flash of unstyled content), and hot-reloads whenever a CSS file changes on disk. Each local file gets its own `<style>` tag, and both local files and the site's own `<link>` stylesheets can be switched on and off live while the page is open. All of this — the injector, the source toggling and the debug CLI — talks to Chrome only through the **page-level** Chrome DevTools Protocol (CDP): every connection is opened directly to one page's own websocket, never to the browser-level websocket. That's deliberate — see **Rules for working on this tool** below.

## Commands

| Command | Description |
|---------|-------------|
| `npm run dev` | Run the injector (launches/reuses Chrome, navigates to the URL, injects CSS, watches for changes) |
| `npm run css -- <command>` | Toggle local files and remote stylesheets on/off while the page is open |
| `npm run dbg -- <command>` | Debug CLI: screenshots, computed styles, CSS cascade inspection, viewport emulation, HTML preview |
| `npm run clamp -- <px>` / `npm run vw -- <px>` / `npm run vh -- <px>` | Convert a pixel size to a `clamp()`/`vw`/`vh` value against a 1920×1080 base |
| `npm run img:png -- <folder> [--force]` | Convert every `.jpg`/`.jpeg`/`.webp` directly in `<folder>` to PNG, into `<folder>/png/` |
| `npm run img:compress -- <folder> [--force] [--max <size>] [--max-width <px>]` | Compress every `.jpg`/`.jpeg`/`.webp`/`.png` directly in `<folder>` to ≤ 1 MB (same format), into `<folder>/compressed/` |
| `npm run cms -- <command>` | Pull the dealer's CMS snippets, pages, CSS and head HTML into the repo, diff them, and (with `--yes`, after the user approves) publish local changes back, with backups and verification |
| `npm run build` | Build with Vite |
| `npm run typecheck` | TypeScript type checking |
| `npm start` | Run the built version |

## Toolbox Layout

```
src/
├── shared/            # code used by 2+ tools (cdp.ts: page-level CDP client; image-files.ts: list images)
└── tools/
    ├── css-injector/   # injector, `css` and `dbg` CLIs
    ├── units/          # clamp / vw / vh converters
    ├── image-convert/  # jpg/jpeg/webp → png (img:png)
    ├── image-compress/ # images → ≤ 1 MB, same format (img:compress)
    └── cms/            # CMS pull / diff / push / restore (cms)
```

- **One folder per tool**, `src/tools/<name>/` (kebab-case), with its own entry point(s), its own config file if it needs one, and its own section in this file.
- **A tool may import from `src/shared/` but never from another tool's folder.** If two tools need the same code, move it into `src/shared/` instead of cross-importing.
- **Existing npm script names are a stable interface** — don't rename them. New tools get namespaced scripts, e.g. `img:png`, `img:compress`.
- Dealer working files (`styles/`, `scripts/`, `snippets/`, `debug/`, `.cssinjector*.json`) stay at the repo root and belong to the CSS injector.
- Adding a tool = a new folder under `src/tools/`, a new script in `package.json`, a new section here.

## Branches: Toolbox vs. Dealers

This repo is a toolbox for building, fixing and migrating many **independent** dealer sites.

- **`master` is the toolbox**: tools, skills, docs. Toolbox changes are made on a feature branch and merged into `master` only.
- **Each dealer gets its own branch**, cut from `master` by `/set-up`, holding only that dealer's site work (`styles/`, `scripts/`, `.cssinjector.json`).
- **Dealer branches are never merged** into `master` or into each other.
- **Updating a dealer branch from `master` happens only when the user asks** (e.g. "rebase sun-city-rv-inc on master"). Don't suggest it or do it on your own — by default a dealer branch keeps the toolbox version it was cut with, and new toolbox features reach a dealer the next time a branch is cut from `master`.
- When asked: `git rebase master <dealer-branch>` (dealer commits only touch `styles/`, `scripts/`, `snippets/`, `.cssinjector.json`, so it normally applies cleanly). Note the old tip first so it can be restored, and confirm before force-pushing a branch that already has a remote.
- Never commit dealer-specific work to `master`.

## Image Converter (`npm run img:png`)

Converts images for upload to a dealer site. `npm run img:png -- <folder>` converts every `.jpg`, `.jpeg` and `.webp` (any letter case) **directly** in `<folder>` to PNG:

- Output goes to `<folder>/png/<same name>.png`. Pixel size and WebP transparency are kept; JPEG EXIF rotation is applied so phone photos aren't sideways.
- **Originals are never touched**, other files are never opened, and subfolders (including `png/`) are not scanned.
- An existing PNG is skipped unless `--force` is passed. Two sources that map to the same PNG name (`logo.jpg` + `logo.webp`, compared case-insensitively) → the first in name order wins, the rest are skipped as a name conflict even with `--force`.
- A broken file is reported as `failed` and the rest still convert. Exit code is `1` if any file failed or the folder doesn't exist, else `0`.
- PNG is lossless, so output is often larger than the source; use `npm run img:compress` to shrink them.
- Never put test or dealer images in the repo — point the command at a folder outside it, or don't commit the results.

## Image Compressor (`npm run img:compress`)

Shrinks images for upload to a dealer site. `npm run img:compress -- <folder>` processes every `.jpg`, `.jpeg`, `.webp` and `.png` (any letter case) **directly** in `<folder>` and writes each to `<folder>/compressed/<same name>`, at most **1 MB (1,000,000 bytes)**:

- Files already under the limit are **copied unchanged**, so `compressed/` is a complete upload set.
- Larger files **keep their format** and take the first step that fits: JPEG/WebP quality 85 → 75 → 65 → 60; PNG lossless → palette (reduced colors) q90 → q75 → q60. Only if none fit are dimensions reduced — never below 1000 px on the longest side. Still too big → `failed`, nothing written.
- Transparency is kept; EXIF rotation is applied; camera metadata is dropped.
- `--max <size>` changes the limit (`800KB`, `1.5MB`, bytes; decimal units). `--max-width <px>` scales wider images down first, even ones already under the limit.
- Existing output is skipped unless `--force`. A broken or impossible file is reported as `failed` and the rest still run. Exit code `1` if anything failed or the arguments/folder are bad, else `0`.
- Up to 4 files are processed at once (the JPEG encoder is single-threaded); output lines still print in name order. 50 camera-sized photos ≈ 25 s.
- Never put test or dealer images in the repo.

## CMS Sync (`npm run cms`)

Reads and publishes the dealer's CMS content (Umbraco under `/rebraco`) through the user's own signed-in CMS tab in the injector's debug Chrome. Run it from the dealer branch's repo root: it reads `.cssinjector.json` and keeps `snippets/.cms-map.json` (committed), which records each file's CMS id, field and last-pulled fingerprint.

**One-time setup per session:** `npm run dev` is running; in its debug Chrome, open `https://www.interactcp.com/manage` in a **new tab** (never the injector's own tab: it injects the dealer CSS into whatever that tab shows), sign in, and impersonate the dealer. The user signs in; never type a password. Impersonation is session-wide: check it, and say so before switching it.

| Command | Does |
|---|---|
| `whoami` | The impersonated account, its domains, and which one matches `.cssinjector.json`. Exit 1 on no match. |
| `tree [--depth n]` | The matched domain's pages and snippet folders with their ids |
| `pull [--force]` | Every snippet (folders kept) → `snippets/<path>/<name>.html` (+ `-footer-scripts.html`), the homepage → `snippets/pages/home.html`, the dealer CSS → `styles/home.css`, the head HTML → `snippets/site/head.html`. Files with local changes are `skipped` unless `--force`. |
| `pull page <name…>` | Only those pages → `snippets/pages/<name>.html` |
| `diff [file…] [--show]` | `same` / `local` / `remote` / `both` / `unmapped` per file; `--show` prints the changed lines |
| `push <file…>` / `push page <name…>` | Preview (`would-push … +N/-M lines`). With `--yes`: publish (see below). |
| `css pull` / `css push` | `styles/home.css` ↔ the domain node's `default.css` |
| `head pull` / `head push` | `snippets/site/head.html` ↔ the domain node's head HTML (Developer tab) |
| `restore <id> [backupFile] [--alias a]` | Publish a backup (default: the newest for that id) back, with the same checks |

Every write (`push`, `css push`, `head push`, `restore`):

- **needs `--yes`, and the user's approval in this conversation first.** Run it without `--yes`, show the user the preview, ask, then run it again with `--yes`.
- rechecks the impersonated account and domain, and refuses an item changed in the CMS since the last pull (`remote`/`both`) unless `--force`;
- refuses known pitfalls before writing: an `ImageRotator` `assetId` that isn't a number, a block element inside `<a>`, an empty dealer stylesheet;
- backs up the current value to `debug/cms-backup/<id>-<alias>-<time>.<ext>` (git-ignored). Domain-node saves also keep safety copies of the other stylesheet in `debug/cms-backup/safety/`, which `restore` never picks by default;
- after publishing: re-reads the item (same content, same `UMBRACO_MACRO` count), checks that no other field changed, fetches the homepage and `/contact-us` (a 404 there is skipped: new builds may not have it) plus the page itself, for `An error occurred while rendering the macro`, and for `css push` waits up to 60 s for the public `<id>_default.css` to serve the new CSS (CloudFront caches it for 5 more minutes for visitors);
- updates `snippets/.cms-map.json` as soon as the re-read matches, so a later check failing doesn't make the next push look like a remote change;
- on failure prints `failed …` and exits 1. The line adds `(restore: npm run cms -- restore <id> --yes)` only when the CMS may have changed; a failure before the save says `nothing was published`, and CDN lag gets no restore hint. `restore` backs up what it replaces, so running it twice undoes the first restore; the domain node needs `--alias defaultSiteStylesheet` or `--alias pageHeadHtml`.

Gotchas:

- The domain node's stylesheets are **files**, not node fields: `GetById` returns `""` for them, and a save of the domain node rewrites them. The tool reads both first and refuses to save if it can't; never save a Website node any other way.
- The CMS editor (TinyMCE) reformats markup it publishes: line breaks between tags go, `<img>` becomes `<img … />`. A file published by hand will show as differing from the repo copy; `pull` brings back what's really in the CMS.
- New items (a new snippet or page) are created in the CMS by the user; then `pull` maps them.

## Fix Priority

Try fixes in this order, and say in the final report which layer a fix landed in (and why, if it wasn't CSS):

1. **CSS** in `styles/home.css` — the default. Follow **CSS Style Rules** below.
2. **HTML** — when markup itself has to change (an element is missing, nested wrong, or needs a new attribute). Preview the change live with `dbg replace` / `dbg inner` (see below), confirm it looks right, then publish it with `npm run cms -- push` after the user approves (see **CMS Sync**), or hand the user the final markup to paste in. Outside `npm run cms`, nothing edits the CMS.
3. **JS** — last resort, only when CSS and HTML genuinely can't do it (e.g. a broken third-party script, a site bug that needs a workaround). Requires `"scripts": true` in `.cssinjector.json` (default `false`); files go in `scripts/`. Must be a guarded IIFE, idempotent (it runs at document-start **and** may re-run on hot reload), and must not assume jQuery or the DOM exist yet — `window.jQuery` is undefined at document-start even on jQuery-using sites.

## CSS Style Rules

1. **Always use `styles/home.css`.** Every CSS change goes in this one file — don't create new CSS files.
2. **Add all new changes at the end of `home.css`.** Don't insert new rules into existing sections higher up, even if a related section exists.
3. **Never import anything in `home.css`** — no `@import` of stylesheets, fonts or anything else. Use fonts and assets the site already loads.
4. **Start each new section with a section comment:**
   ```css
   /*
   =====
   Section Name
   =====
   */
   ```
5. **Never add inline comments.** The section comment above is the only comment allowed.
6. **Keep selectors simple and scoped to their section.** Always start the selector from the section the element lives in — a homepage section class (`.home-hero`, `.home-search`, `.home-welcome`) or a parent element's id (`#site-header`, `#site-footer`) — then go straight to the target: `.home-hero h2`, `#site-header .logo img`. No long descendant chains or stacked classes added "just in case". Write it the way a person would by hand. If `dbg why` shows the scoped selector loses, add one level of specificity, not five.
7. **Prefer `display: flex`** for layout — over floats, `inline-block`, `table` or grid — unless a different layout is clearly better.
8. **Use the existing brand color variables** instead of hardcoded hex values: `--primary-bg-color`, `--secondary-bg-color`, `--tertiary-bg-color`, `--accent-bg-color` and their matching `-text-color` / `-hover-color` variables, defined in `:root` at the top of `home.css`. Hardcode a color only when no variable matches.
9. **No `text-decoration: underline` on link hover** unless the user asks for it. Every `a:hover` (and `a:focus`) rule uses `text-decoration: none`.
10. **Write CSS a support person can troubleshoot.** Someone with basic CSS knowledge should be able to find a rule with DevTools, see what it does, and change it without breaking something else:
    - **One selector per element, one declaration per line**, with plain properties (`margin-top: 20px`, not a `margin` shorthand that silently resets the other three sides).
    - **No clever selectors.** Avoid `:has()`, `:not()` chains, `:nth-child()` math, sibling combinators (`+`, `~`) and attribute-substring matches (`[class*="..."]`) when a simple class or tag would do.
    - **Avoid `!important`** unless `dbg why` shows the winning rule already uses it (e.g. bundled site CSS); then match it, don't stack more.
    - **No magic numbers.** Avoid negative-margin nudges, `transform` offsets and `position: absolute` tricks to fix layout that flex/padding can fix normally.
    - **If an element can't be reached with a short scoped selector (rule 6), add a class to the markup instead of writing a complex selector**, but only when it's genuinely needed. Name it after the section and what it is (`.home-hero-cta`, `.home-welcome-image`, not `.fix-1` or `.blue-box`), add it through the HTML layer (see **Fix Priority**: preview with `dbg replace`/`dbg inner`, publish with `npm run cms -- push` after approval), and mention the new class in the report.
11. **Format CSS and HTML, both locally and on the CMS.** Before committing, run Prettier (the repo's `.prettierrc.json`: 4-space indent, closing tags on their own line) on every CSS/HTML file you changed, e.g. `npx prettier --write styles/home.css snippets/pages/about-us.html`. Then publish the **formatted** file with `npm run cms` (`push`, `css push`, `head push`, after the user approves), so the CMS holds the same readable copy as the repo. Markup handed to the user to paste is formatted the same way. Publishing by hand through the CMS editor (TinyMCE) strips line breaks between tags, which is one more reason to publish through `npm run cms`.

## Fast Fix Loop

The default workflow for a style request — resolve the element, understand *why* the current CSS looks the way it does, try a fix live, then commit it to a file:

```
npm run dbg -- batch <<'EOF'
find "Reviews"
box ".reviews"
why ".reviews img" width
preview ".reviews img{width:320px}"
crop ".reviews" --at 375,1200
preview --save styles/home.css
EOF
```

`preview --save` appends to the end of the file, which satisfies the "new changes at the end" rule — but it does not add a section comment, so add one before the saved block when it starts a new section.

- **Run `why` before writing an override.** `dbg why <selector> <property>` names the winning rule, its specificity, and where it comes from (`styles/<file>:<line>` for our own CSS, a URL for the site's remote CSS, `inline <style>:<line>` for the page's own embedded `<style>` blocks). That tells you whether the new rule needs `!important`, a more specific selector, or nothing at all — instead of guessing and re-checking.
- After saving, check the injector's own terminal output for `WARNING <file>:<line> invalid declaration` (a typo like `widht:` that Chrome silently drops), and run `npm run dbg -- errors` if the page itself looks broken — it surfaces console errors/exceptions and failed network requests.
- A screenshot URL in a request (e.g. a prnt.sc link) is only a visual hint — always resolve the real element with `find`/`box` before styling anything.
- `dbg batch` runs several commands over one connection and prints one JSON line per command as it completes, so a whole investigation is one tool call instead of many.

## Toggling CSS Sources

`npm run css -- <command>` edits `.cssinjector.state.json` (gitignored); the running injector watches that file and applies changes live, with no reload:

| Command | Effect |
|---|---|
| `list` | Show every local file and remote stylesheet, on or off |
| `off <file\|pattern>` / `on <file\|pattern>` | Disable/enable one local file (by id, e.g. `home.css`) or one remote href pattern (`*` wildcards allowed) |
| `solo <file>` | Disable every local file except this one |
| `remote-off-all` / `remote-on-all` | Disable/enable every remote stylesheet — see the page with none of the site's own CSS |
| `reset` | Back to the config defaults (`stripPatterns`) |

Use this to answer "is this bug caused by our CSS or the site's?": `css solo <file>` (or `css off <file>`) to isolate our own styles, then `css remote-off-all` to rule the site's CSS in or out entirely. `.cssinjector.state.json` can also be edited directly — it holds `disabledLocal`, `disabledRemote` and `viewport`.

## Debug CLI Reference (`npm run dbg`)

Connects directly to the site tab's own page websocket — see **Rules for working on this tool**. Every command takes `--pretty` for indented JSON.

| Command | Output |
|---|---|
| `find <text> [limit]` | Deepest elements containing the text, each with a suggested selector + box + text preview |
| `box <selector>` | Box model, layout (display/flex/max-width/text-align) and the 6-level ancestor chain |
| `why <selector> <property>` | Which rule wins for that property, its specificity and origin (`file:line`), the overridden/invalid rules, and an inherited-from fallback |
| `rules <selector> [--ua]` | Every matched rule for the element, strongest first, with origin and declarations (`--ua` includes user-agent default rules) |
| `styles <selector> [--all]` | Curated computed-style properties by default (layout/box/font/color); `--all` for the full computed style dump |
| `select <selector>` | Per-element info: tag, classes, visibility, opacity, bounding box |
| `outline [selector\|reset]` | Red outline overlay on matches (or every element) + screenshot |
| `check <selector> [widths...]` | Per-width (default: all Bootstrap breakpoints) display/visibility/box/inViewport |
| `screenshot [path]` / `fullpage [path]` | Screenshot the viewport / whole page |
| `crop <selector> [path]` | Screenshot just one element |
| `html [selector]` | outerHTML of an element, or the whole page |
| `eval <expression>` | Evaluate JS in the page and return the JSON result |
| `preview <css\|@file\|reset>` | Apply/replace/clear a persistent `<style id="debug-preview">` on the page |
| `preview ... --save <path>` | Append the current preview CSS to a file inside `styles/`, then clear the preview — what was tested is exactly what gets saved |
| `set <selector> <prop> <value>` | Append one declaration to the preview stylesheet |
| `replace <selector> <html\|@file>` | Preview an HTML change (replaces outerHTML; backs up the original) |
| `inner <selector> <html\|@file>` | Same, but replaces only innerHTML |
| `restore [selector]` | Undo `replace`/`inner` (all of them, or just one selector) |
| `bp <xs\|sm\|md\|lg\|xl\|xxl\|reset> [height]` / `resize <width> [height]` | Set (or clear) the emulated viewport — persists across navigations until `bp reset`, because it's stored in the state file and applied by the injector's own session. Prints the size the page really ends up at. |
| `unfreeze` | Recover a tab stuck at a wrong size or that won't scroll: brings it to the front, clears emulation, nudges the window size, bumps the state file, reports `innerWidth/innerHeight`, `scrolls` (wheel test) and hints |
| `errors [--clear]` | Console errors/warnings, uncaught exceptions and failed/4xx+ network requests since the last navigation |
| `batch [@file]` | Run several of the above over one connection (or pipe them via stdin), one JSON line per command |

Screenshots (`screenshot`/`fullpage`/`crop`/`outline`) save to `./debug/` as JPEG, quality 70, downscaled to at most 1280px wide by default — pass `--png` for lossless or `--full-res` to skip the downscale, and `--at 375,768,1200` to capture one image per width in a single call.

**Screenshots and a frozen tab.** Chrome draws no frames for a hidden tab (minimized window, or behind another tab), so a capture there waits forever. If the connection then closes mid-capture (dbg killed by a `timeout`), Chrome never puts the tab's size back: it stays at the clip's size, and after a `captureBeyondViewport` capture it also never scrolls again (wheel, keys and touch, even after a reload; only a new tab fixes it). A tall `captureBeyondViewport` capture is slow enough to be killed mid-way even on a visible tab. So dbg:
- brings a hidden tab to the front before capturing (`Page.bringToFront`), and fails fast with a message if it stays hidden;
- never uses `captureBeyondViewport`: a clip that fits is scrolled into view, and a taller one or `fullpage` uses dbg's own temporary `Emulation.setDeviceMetricsOverride`, which Chrome drops by itself if the process dies;
- waits for a pending capture before disconnecting, clears its own emulation in `finally`, and also cleans up on Ctrl+C/SIGTERM;
- stops each command (each `batch` line) after 60 s, so an outer `timeout` never has to kill it. Don't wrap dbg in a `timeout` shorter than about 90 s. On Windows, killing `npm run …` may leave the `node` child running.

If a tab is frozen anyway, run `npm run dbg -- unfreeze`. If it reports `"scrolls": false`, close the tab and restart `npm run dev`.

## Auto-Debug Workflow

When the user says "help me debug X" (where X is a CSS selector), run one batch call covering `styles`, `select`, `why` (for whichever property is actually in question), and `outline`:

```
npm run dbg -- batch <<EOF
styles "X"
select "X"
why "X" <property>
outline "X"
EOF
```

Explain the findings (computed styles, bounding box, visibility, which rule wins and from where), then **ask for permission** before applying any fix.

## Architecture

```
src/
├── shared/
│   ├── cdp.ts                 # Cdp: a minimal CDP client bound to ONE page's own websocket (never the
│   │                          # browser-level websocket) — see Rules below. Used by css-injector and cms.
│   │                          # pickSitePage() skips interactcp.com tabs so dbg/css never act on the CMS.
│   └── image-files.ts         # listImageFiles(folder, extensions) — used by both image tools.
└── tools/
    ├── css-injector/
    │   ├── index.ts        # CLI entry point (commander). Launches/reuses Chrome, connects Cdp to the
    │   │                    # site tab, sets up basic auth + console/network capture, syncs CSS/JS at
    │   │                    # document-start, watches styles/, scripts/ (opt-in) and the state file.
    │   ├── config.ts        # Config type, defaults, and .cssinjector.json loading.
    │   ├── chrome.ts         # Finds and spawns the system Chrome with a dedicated --user-data-dir
    │   │                    # (required: Chrome 136+ ignores the debug port on the default profile),
    │   │                    # or reuses one already listening on the port.
    │   ├── injector.ts       # syncCss/syncJs (register + live-apply via Page.addScriptToEvaluateOnNewDocument
    │   │                    # and Runtime.evaluate), applyViewport, enableBasicAuth (Fetch-based).
    │   ├── page-runtime.ts   # The code that actually runs INSIDE the page: one <style> per local file,
    │   │                    # link.disabled toggling for remote sheets, a MutationObserver to reassert
    │   │                    # both against late-inserted site markup.
    │   ├── state.ts          # .cssinjector.state.json (disabledLocal/disabledRemote/viewport) — the
    │   │                    # single source of truth for live toggling, shared by the injector and CLIs.
    │   ├── sources.ts        # Reads local CSS/JS files as separate {id, content} entries.
    │   ├── watcher.ts         # Generic debounced chokidar watcher.
    │   ├── console-log.ts     # Captures console errors/exceptions/failed requests to debug/console.jsonl.
    │   ├── css-lint.ts        # CSS.supports()-based check for invalid declarations, logged as warnings.
    │   ├── css-cli.ts         # npm run css -- <command>
    │   └── dbg.ts             # npm run dbg -- <command>
    ├── units/
    │   └── clamp.ts / vw.ts / vh.ts   # Standalone px → clamp()/vw/vh converters.
    ├── image-convert/
    │   ├── index.ts       # npm run img:png — args (util.parseArgs), per-file output, summary, exit code.
    │   └── convert.ts     # listSources / planConversions / convertOne (sharp). No console output.
    ├── image-compress/
    │   ├── index.ts       # npm run img:compress — args, skip/--force, worker pool (≤ 4 at once), ordered output, summary.
    │   └── compress.ts    # compressOne (copy or quality ladder → resize fallback), parseSize, formatBytes. No console output.
    └── cms/
        ├── index.ts       # npm run cms — commander: whoami, tree, pull, diff, push, restore, css, head.
        ├── session.ts     # Finds or opens the CMS tab (PUT /json/new), page-level Cdp, waits for the /rebraco
        │                  # iframe; iframeFetch() runs fetch inside it so requests carry the user's session.
        ├── api.ts         # GetNodes / GetById (strips `)]}',`), CodeMirror GetFileContents (domain CSS files),
        │                  # readField, saveField (replays the editor's PostSave; fills both stylesheets first).
        ├── identity.ts    # Impersonated account (#ddlAsAccount) + domain matched to .cssinjector.json.
        ├── map.ts         # normalize/fingerprint, snippets/.cms-map.json, file ↔ (id, alias), syncState.
        ├── pull.ts        # collectItems (snippets walk, pages, domain CSS/head) and pull (write files + map).
        ├── diff.ts        # Per-file state + a simple changed-lines diff.
        ├── push.ts        # pushFiles / restore: lint, state check, backup, save, verify, map update.
        ├── verify.ts      # Re-read, other-fields-unchanged, render check, public CSS, homepage <head>.
        ├── lint.ts        # Pre-publish pitfalls (rotator assetId, block element in <a>), macro count.
        ├── backup.ts      # debug/cms-backup/ (+ safety/) write/list.
        └── output.ts      # .cssinjector.json read, `[cms] <status> <item>` lines, summary, exit code.
```

## Config

Config is loaded from `.cssinjector.json` in the project root (copy `.cssinjector.example.json` to start). CLI flags on `npm run dev` override config file values.

```json
{
  "url": "https://example.com",
  "dir": "./styles",
  "include": "**/*.css",
  "exclude": "",
  "headless": false,
  "stripPatterns": [],
  "username": "",
  "password": "",
  "chromePath": "",
  "scripts": false,
  "jsDir": "./scripts",
  "jsInclude": "**/*.js"
}
```

- `stripPatterns` — remote stylesheet href patterns disabled by default (before any `npm run css` toggling), `*` as a wildcard, e.g. `"//assets.example.com/*.default.css"`. This is a *default*, not a permanent strip — `npm run css -- on <pattern>` re-enables it live.
- `username` / `password` — HTTP Basic Auth credentials, answered only for the site's own origin (via a `Fetch.authRequired` handler) so they're never sent to a CDN or third-party request. Leave both `""` to disable auth.
- `chromePath` — override Chrome's install location; leave `""` to auto-detect.
- `scripts` — enables JS injection (see **Fix Priority**). Default `false`.
- `jsDir` / `jsInclude` — where JS files are read from when `scripts` is `true`.

## Rules for Working on This Tool

- **Writes to the CMS go only through `npm run cms` with `--yes`, after the user approves in the conversation** (constitution v1.3.0). No browser automation, `dbg eval` or ad-hoc script may save CMS content; without the tool, hand the markup to the user.
- **Connect only through `Cdp.connectToSite()` (the `cms` tool: `Cdp.connect()` to its own CMS tab's page websocket) or an already-open `Cdp` session — a single page's own websocket, never the browser-level websocket, and never `Target.*` calls.** This is the fix for a real bug: the old Puppeteer-based version connected at the browser level and auto-attached to every target, including an open DevTools window's own frontend (itself a CDP target) — and attaching to it made it render a second, nested DevTools inside itself. A page-level connection cannot see or touch the DevTools frontend at all, so that failure mode is structurally impossible here. Don't reintroduce a browser-level connection (Puppeteer or otherwise) to "fix" something — there's almost certainly a page-level way to do it.
- Any function passed to `cdp.evaluate(fn, ...args)` runs **inside the page**, serialized to a string. It must be entirely self-contained — no references to anything outside the function, only its own parameters.
- Never pass `captureBeyondViewport` to `Page.captureScreenshot`, and never let a dbg process disconnect while a capture is pending (see **Screenshots and a frozen tab**). `dbg unfreeze` is the one place that uses `Browser.getWindowForTarget`/`Browser.setWindowBounds`, sent over the page's own websocket (still no browser websocket, no `Target.*`), because only a real window resize resets a size left by an aborted capture.
- CDP emulation (`Emulation.setDeviceMetricsOverride`, etc.) belongs to the connection that set it and disappears when that connection closes. A short-lived `dbg` command can't make a viewport change persist — that's why `bp`/`resize` write to the state file instead, and the injector's long-lived session applies it.
- The TypeScript in `src/` runs directly on Node (no build step for `npm run dev`/`dbg`/`css`): relative imports use an explicit `.ts` extension, type-only imports use `import type`, and the syntax stays "erasable" (no `enum`, no `namespace`, no constructor parameter properties).

## CMS Shortcodes

Any HTML handed to the user for the CMS (pages, snippets, forms, hero/footer markup, meta text) should use the Ignite shortcodes instead of hardcoding dealer info, so a name/phone/address change is one edit in the dealer's settings instead of a hunt through every page. The CMS replaces them server-side when the page renders.

| Shortcode | Renders | Source |
|---|---|---|
| `[#DealerName]` | Dealer name | Company Profile. Use it wherever the dealer's name appears in copy (About Us blurbs, SEO/meta text). |
| `[#DealerPhone]` | Primary lot's phone, formatted: `(555) 555-5555` | Primary lot |
| `[#DealerPhoneNoFormat]` | Primary lot's phone, digits only: `5555555555` | Primary lot. For `tel:` links. |
| `[#DealerAddress]` | Primary lot's full address | Primary lot |
| `[#DealerCity]` / `[#DealerState]` | Primary lot's city / state | Primary lot |
| `[#DealerLocation]` | Auto-formatted location list (changes with the number of lots and states) | All lots. Preferred on multi-location pages. |
| `[#CreditAppUrl]` | The Credit App URL | Domain node, Developer tab. Use for every financing/credit-app link or button. |
| `[#DealerAssetsFolder]` | The dealer's assets folder name | Company Profile. Mostly in the Developer area (favicons etc.). |

Phone link pattern:

```html
<a href="tel:[#DealerPhoneNoFormat]">[#DealerPhone]</a>
```

**Multi-location dealers:** every `Dealer*` shortcode above (except `DealerName`, `DealerLocation`, `CreditAppUrl`) only returns the **primary** lot. For a specific lot use the per-lot forms: `[#LotPhone-{lotdesc}]`, `[#LotPhoneNoFormat-{lotdesc}]`, `[#LotAddress-{lotdesc}]`, `[#LotCity-{lotdesc}]`, `[#LotState-{lotdesc}]`.

- `{lotdesc}` is the lot's **Lot Name** field, lowercased with spaces and every other non-alphanumeric character removed: "Denton" → `denton`, "Chichester, NH" → `chichesternh`, "Knoxville Turkey Creek TN" → `knoxvilleturkeycreektn`. E.g. `<a href="tel:[#LotPhoneNoFormat-denton]">[#LotPhone-denton]</a>`.
- Lot shortcodes only render if that lot is enabled on the dealer's domain.
- The Lot Name isn't visible on the public site — if you don't know it, ask the user instead of guessing a `{lotdesc}`.

Gotchas:

- Shortcodes are **not** expanded by `dbg replace` / `dbg inner` previews (those write straight into the live DOM), so the preview shows the literal `[#DealerPhone]` text. For previews, either accept the literal text or temporarily preview with the real value — but the markup handed to the user keeps the shortcode.
- Hardcode a value only when it shouldn't track the dealer settings: a department's own number or extension (`tel:6239798585,113`), a lot-specific value with no known `{lotdesc}`, or text the user explicitly wants fixed. Mention any hardcoded dealer info in the report.

## New Dealer Setup (`/set-up`)

When the user gives a dealer name and a build-site link (or types `/set-up`), follow the skill in [.claude/skills/set-up/SKILL.md](.claude/skills/set-up/SKILL.md). In short: slug the dealer name into a branch, create it from an up-to-date `master` and check it out, fill in `.cssinjector.json` (`url`, basic auth detected with `curl`, `stripPatterns` reset to `[]`), commit, and report back.

## Custom Forms (`/custom-forms`)

When the user asks to create a new lead form or update an existing one (fields, `FormType`, redirect, lead email routing), follow the skill in [.claude/skills/custom-forms/SKILL.md](.claude/skills/custom-forms/SKILL.md). In short: forms are configured by case-sensitive hidden inputs at the bottom of the form markup — `FormType` (ICC inbox label) and `AjaxTarget` (`/Forms/Ajax`, never edited) on every form, the default `RedirectUrl`/`SuccessMessage`/email-template fields, and optional `AccountOverRideEmail`. Custom questions use `jem[Group]_Field` names. Build new forms from a working form on the same site, preview with `dbg replace`, and hand the user the markup to paste into the CMS.

## Content Migration (`/content-migration`)

When the user gives an old-site page URL and asks to create or migrate that page, follow the skill in [.claude/skills/content-migration/SKILL.md](.claude/skills/content-migration/SKILL.md). In short: one file per page in `snippets/pages/`, built on [snippets/pages/base.html](snippets/pages/base.html) with **plain Bootstrap 3** (rows/cols, `img-responsive`, carousel) and only minor, page-scoped CSS tweaks at the end of `home.css` when Bootstrap can't get close to the old look. Fetch the old page with `curl` (never navigate the debug tab cross-origin — it breaks the injector), verify image order byte-for-byte before mapping `internal/<page>-<n>.png`, rewrite old links to new paths, never put block elements inside `<a>` (the CMS editor moves them out), forms go in `snippets/forms/` via `/custom-forms`, and preview with `dbg inner ".pageContent"` on an existing subpage.

## Kenect Reviews (`/kenect-reviews`)

When the user shares an old-site URL that has the Kenect reviews/testimonials carousel and wants it on the new site, follow the skill in [.claude/skills/kenect-reviews/SKILL.md](.claude/skills/kenect-reviews/SKILL.md). In short: `curl` the old page and copy the `data-publicId` from the `reviews_widget.min.js` script, then hand the user two pieces: a loader script for the page's **Page Footer Scripts** (Developer tab), which appends the Kenect script into `#reviews-widget`, and a `<div id="reviews-widget">` container for the page content. The CMS doesn't allow scripts inside content. Preview by inserting both live with `dbg eval`, and add only section spacing in `home.css`.

## Start a Build (`/start-build`)

When the user gives a Figma link or a mockup image for a dealer that's already set up and asks to start the build, follow the skill in [.claude/skills/start-build/SKILL.md](.claude/skills/start-build/SKILL.md). In short:

1. `npm run cms -- whoami`, then `npm run cms -- pull`: the dealer's snippets, homepage, CSS and head HTML land in `snippets/` and `styles/home.css`. Commit.
2. Read the mockup: Figma text styles and the Typography variables; never press Shift+D.
3. Rewrite the snippets to match it.
4. Publish with `npm run cms -- push <files>` (preview), and only after the user says yes, `--yes` (backup, publish, verify).
5. Replace the obsolete homepage CSS with new sections at the end of `home.css`; publish it with `cms css push` (and the font `<link>` with `cms head push`), again only after a yes.
6. Refine type and layout at 375–1600 px.

## List of Fixes Workflow

When the user provides a numbered list of CSS fixes/features to apply to the target site:

1. **Read the existing styles** – Read all CSS files in `./styles/` to understand current state.
2. **Process each item sequentially** – Start from item 1 and work through the list in order. For each item, follow **Fix Priority** and the **Fast Fix Loop** above; the resulting CSS goes at the end of `styles/home.css` (see **CSS Style Rules**).
3. **Commit each task separately** – After completing each item, commit with a message describing the fix (e.g., "fix: add hover to dealer logo on header"). Use `git add -A` and `git commit -m "..."`.
4. **Unresolvable issues** – If an issue cannot be resolved (missing element, unclear requirement, technical limitation), note it in the final report and move to the next item.
5. **Report** – After processing all items, report back with a summary of what was completed and any TODOs left behind.

## AI Search Assistant Snippets

`snippets/ai-search-assistant/` holds the reusable markup for embedding the AI-powered search widget into a dealer's homepage hero:

| File | Purpose |
|------|---------|
| `ai-widget.html` | The hero shell template: two Umbraco macro-snippet placeholders sandwiching a `.collapse.home-hero-search` div with a `{{PLACE EXISTING SITE HERO RV SEARCH SNIPPET HERE}}` marker — paste the dealer's existing search form snippet into that marker when building the widget into a new hero. |
| `mobile-ai-button.html` | A mobile-only (`visible-xs visible-sm`) macro-snippet holder for the AI widget's mobile entry point. |
| `ai-default-mode.html` | Optional script for the homepage's Page Footer Scripts that makes the hero open on the AI Search tab (`window.AISearchConfig.defaultSearchMode = 'ai'`). Must run after the platform's `ai-search-cta.js`. |
| `original-search.html` | Placeholder for the dealer's original (pre-AI-widget) search form snippet, for reference/rollback. Currently empty — fill it in per-dealer when doing this migration. |
| `mobile-search-fixes.md` | CSS to make the header Search button open the mobile search panel (`.top-search-mobile`) on `/rv-search` and `/search-assistant`, and why each rule is needed. |

Gotchas for this widget:
- **Markup contract on new builds:** the AI widget's shell must **not** reuse `id="topSearchForm"` (use `.ai-search-shell` / `#topSearchFormDesktop` / `#topSearchFormMobile` instead), and its filter container must be **`.ai-search-filters`**, not `.home-hero-search`. Otherwise the site's own `html.search-mode-ai #topSearchForm { display:none }` rule hides the widget's own ancestor in AI mode, and any theme that hides `.home-hero-search` hides the whole filter form. A legacy build still nesting the widget inside a `#topSearchForm` shell needs `html.search-mode-ai #topSearchForm:has(> .search-toggle-wrapper){display:block!important}` plus `.search-toggle-wrapper .home-hero-search{display:block!important}` until migrated.
- **Duplicate `#topSearchForm`:** some hero macros render two elements with `id="topSearchForm"` — an outer shell (holding a hidden orphan Search button) and an inner one with the real filter selects and the visible Search button. The site's own script binds `$('#topSearchForm').find('.SearchButton')` to the *first* match, so only the hidden orphan gets a click handler and the visible button does nothing. Check with `dbg select "#topSearchForm"` (count should be 1) before assuming the button itself is broken.
- **AI accent color:** the AI submit button, input border and sparkles icon all read `var(--ai-search-bg-color, var(--primary-bg-color, #333))`. Set `--ai-search-bg-color` once to brand them; most builds leave it undefined and fall back to `#333`.
- The header **Search button** (`data-toggle="collapse" data-target=".top-search"`) only toggles panel visibility — it is not an AI-mode tab and doesn't switch between Filters/AI.
- Search-form rows: bundled CSS can make the form and its rows `display: inline-block`, letting the last row + button wrap to a second line. Force `display: flex !important; flex-wrap: nowrap` on the form and `flex: 1 1 0 !important` on each row (`!important` is required — the bundled rule already targets the same properties).

## Site Gotchas Worth Knowing

- **jQuery 1.8.3 aborts the rest of a ready-batch when one handler throws.** One unrelated bug (e.g. calling `.attr("name")` on an unnamed `:input`) can silently kill carousel/tab init elsewhere on the page with no visible error — check `npm run dbg -- errors` when something *else* on the page looks broken after a change that shouldn't have touched it.
- Bundled site CSS may ship `top: 7vh !important` on the hero at 992–1200px — an override needs `!important` too (confirm the actual winner with `dbg why`, don't assume).
- `--header-height` (site-defined) and any `--nav-height`-style variable this project defines are **not** the same value — check both before writing a formula that mixes them.
- Mobile dropdown double-tap: a bundled inline jQuery `hover` handler on `li.dropdown` adds `.open` on tap (via `mouseenter`), and Bootstrap's own click toggle then removes it in the same tap — net effect, it takes two taps to open. Fix via a sticky-touch `:hover` display rule instead of re-adding `.open` handling on mobile.
