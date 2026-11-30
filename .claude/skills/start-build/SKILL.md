---
name: start-build
description: Start a dealer homepage build from a mockup. Use when the user gives a Figma link or a mockup image for a dealer site that is already set up (or types /start-build). Pulls the site's CMS snippets and dealer CSS into the repo with `npm run cms`, commits them, reads the mockup, rewrites the snippets to match it, publishes the HTML to the CMS with `npm run cms -- push` (after the user confirms), then styles and refines home.css at every breakpoint.
---

# Start a Build From a Mockup

Input: a **mockup** (Figma link or image) for a dealer whose branch already exists. If the branch doesn't exist yet, run `/set-up` first. If there's no mockup, ask for it.

The phases below run in order. Each one ends with something you can show the user, and the first two end with a commit. **Don't publish anything to the CMS without a yes from the user in this conversation.** Commit only at the points listed, or when the user asks.

Throughout: follow **Fix Priority**, **CSS Style Rules** and **CMS Shortcodes** in AGENTS.md, and the memories about clamp font sizes and asking for font specs.

## 0. Preflight

1. `git branch --show-current` is the dealer branch and `git status --porcelain` is clean.
2. Read `.cssinjector.json` → the build URL (e.g. `https://<site>.builds.interactrv.com/`) and auth.
3. **Only one injector may run.** List node processes running `css-injector`. If one is already running, reuse it and don't start another. Two injectors fight over the same tab and re-apply stale CSS. If you start `npm run dev` yourself, remember its PID: stopping the npm task can leave the node child alive, so kill the PID when you're done.
4. Ask the user for anything you can't find: the image CDN folder (e.g. `/<dealer>/images/home`) and the mockup if it isn't attached.

## 1. Pull the CMS content locally

Use `npm run cms` (see **CMS Sync** in AGENTS.md). It reads through the user's own CMS sign-in in the injector's Chrome.

1. The user signs in once: `https://www.interactcp.com/manage` in a **new tab** of the injector's Chrome (not the injector's own tab, which gets the dealer CSS injected), and impersonates the dealer. Never type a password.
2. `npm run cms -- whoami`. The account must be the dealer and one domain must be marked `← matches .cssinjector.json`. **An account can hold several domains** (e.g. `kehoerv.builds…` and `kehoerv-2.builds…`); the tool picks the one matching `.cssinjector.json`. **Impersonation is session-wide**: if it's on another dealer, tell the user before switching it (Account Hop).
3. `npm run cms -- tree` to see the snippet folders and ids, then `npm run cms -- pull`. It writes every snippet to `snippets/<folder>/<name>.html` (plus `-footer-scripts.html`), the homepage to `snippets/pages/home.html`, the dealer CSS (`<id>_default.css`) to `styles/home.css`, the site head HTML to `snippets/site/head.html`, and `snippets/.cms-map.json`. Macros reference snippets by id (`Snippet="<id>"`); `tree` shows them.
4. Commit: `chore: pull <site> CMS content` (snippets, `styles/home.css`, `snippets/site/head.html`, `snippets/.cms-map.json`).

**Fallback (only if `npm run cms` can't run):** read through the CMS tab the same way the tool does (`/rebraco/ContentTree/GetNodes`, `/rebraco/Content/GetById`, `/rebraco/CodeMirror/GetFileContents?…&suffix=default.css`, all via the `/rebraco` iframe's `fetch`). The Chrome extension blocks returned text that contains URLs or base64, so bundle everything into one JSON file and download it rather than reading it back. Reading this way is fine; **writing** the CMS any way other than `npm run cms` is not (constitution v1.3.0).

## 2. Work against the dealer CSS

`styles/home.css` **is** the dealer's `<id>_default.css` (domain node → **CSS** tab), pulled in step 1. The site head HTML, where Google Fonts links go, is `snippets/site/head.html` (domain node → **Developer** tab).

- Turn the live copy off while you work with `npm run css -- off "*assets.interactcp.com/<dealer>/css/*"` (state file only, undone with `css -- on` or `css -- reset`). Otherwise the old rules keep overriding yours. Avoid `stripPatterns` for this: it becomes the config default, so `css -- reset` would keep the live copy off.
- Watch for a site that links a typo'd file name such as `home..css` (check the homepage's `<link>` tags).

## 3. Read the mockup

**Figma link.** If the Figma MCP is authorized, use it. Otherwise open the link in a new tab with the Chrome extension:

- Layers panel → click a frame → `Shift+2` zooms to it. `Ctrl+click` deep-selects a text layer. `Tab` and `Shift+Tab` move between siblings. Opening `?node-id=<id>` jumps straight to a node.
- The **Design** panel shows text style names that already encode size and line height, e.g. `Text md/Bold · 16/24`. Mixed-style text: select the layer, press `Enter`, double-click a word, read the panel, then `Esc` twice. Never type while in edit mode.
- **Font families** come from **Variables → Typography**. Read the column whose name matches the mode badge on the page frame (e.g. "Serif/Sans 1"): `type/family/display`, `body`, and the size/leading scale. This view is real page text, so `get_page_text` and screenshots both work.
- Colors come from **Variables → Foundations** and from each layer's fill.
- **Never press Shift+D.** Without a Dev Mode seat it sends the team's admins an access reminder.
- Don't open a style editor and change anything. Read only.

**Image mockup.** Measure layout and colors from the image, but ask the user for every font's family, weight, size and line height (memory: ask for font specs).

Write down the section order, each text element's style, and the colors before touching any file.

## 4. Images

When the user gives an image folder: `npm run img:png -- <folder>` (only if JPG/WebP must become PNG), then `npm run img:compress -- <folder>/png` (or the folder itself). Check for files without an extension first. Ask the user for the upload path, save it as a project memory, and `curl` a few files to confirm they're uploaded before you use the URLs.

## 5. Rewrite the snippets to match the mockup

- Edit the local files. Keep the macro holders exactly as they are (`<div class="umb-macro-holder mceNonEditable"><!-- <?UMBRACO_MACRO … /> --><ins>…</ins></div>`).
- Nest snippets instead of duplicating them (e.g. the hero includes the types bar and tow guide with `Snippet="<id>"`), and update `pages/home.html` to the mockup's section order.
- CMS-safe markup: no block elements inside `<a>` (use `span`); full CDN image URLs; shortcodes for dealer data; `title` attributes on logos, phone links and directions links.
- **Types bar:** follow the `types-bar-product-links` memory: `/product/<slug>`, `/product/<slug>/new`, `/product/<slug>/used`. Check each slug's page `<title>`.
- A section that has no snippet needs a new node. Ask the user to create it in the CMS, or give them the markup.
- **Preview every rewritten snippet on the page before it goes near the CMS** (constitution: HTML is previewed with `dbg replace`/`dbg inner` first): `npm run dbg -- replace "<section selector>" @snippets/<path>.html` (or `inner`), then `crop "<section>" --at 375,1600` and `errors`. Macro holders don't render in a preview, so check the nested snippets in their own sections. `dbg restore` when done.
- Show the user the changes, the previews and the open questions (missing IDs, hardcoded values like a fax number). Don't commit yet unless they ask.

## 6. Publish the HTML to the CMS (needs a yes)

1. `npm run cms -- diff` to see what you changed (`local`), then preview: `npm run cms -- push <file…>` (or `push page home`). It prints one `would-push … +N/-M lines` per file and writes nothing.
2. Show the user the list and ask. Only after a yes in this conversation: run the same command with `--yes`.
3. For each file, the tool rechecks the impersonated dealer and domain, refuses known pitfalls (an `ImageRotator` `assetId` that isn't a number, a block element inside `<a>`), refuses items changed in the CMS since the pull (`remote`/`both`: show the user, `--force` only if they agree), backs up the old value to `debug/cms-backup/`, publishes, re-reads it (same `UMBRACO_MACRO` count), and fetches the homepage and `/contact-us` for `An error occurred while rendering the macro`.
4. A `failed` line names the restore command (`npm run cms -- restore <id> --yes`). Tell the user before restoring.
5. Still check by eye: `curl` every rotator `imgUrl` (old slides often 404) and look at the homepage.

If `npm run cms` can't run, hand the user the markup to paste into the CMS. Don't publish any other way.

## 7. CSS

1. **Clean up first.** Delete homepage sections whose markup is gone (old hero, cards, welcome, types bar, the old footer, earlier "build" override blocks). Keep internal-page CSS (tow guides, testimonials, parts, compare, gallery, forms, utility classes) and base header/nav rules you still override. Keep a backup in the scratchpad.
2. **Add new sections at the end of `home.css`**, one section comment each, scoped selectors, flex, brand variables, and `clamp()` from `npm run clamp -- <px>` for every font size, with unitless line heights.
3. **Fonts:** the site loads only Roboto, and `home.css` can't `@import`. Declare the mockup families with fallbacks (`"Poppins", "Roboto", sans-serif`), then add the Google Fonts `<link>` HTML (only the weights used) to `snippets/site/head.html`. Publish it with `npm run cms -- head push` (preview), then `--yes` after the user agrees. Confirm the fonts loaded with `document.fonts` once it's live.
4. **Content width:** measure it from the mockup (the frame is usually 1600 px wide). Override the site's 1570 px `.container` per section with `width: 100%; max-width: <content + 30px>`.
5. **Check:** `npm run dbg -- batch` with `crop "<section>" --at 1600`, `why` for anything that doesn't take, `errors`. Cross-origin iframes such as YouTube show blank in screenshots, so check them with `box` instead.

## 8. Refine

- **Text audit:** read the computed `font-family`, `font-weight` and `font-size/line-height` of every text element at 1920 px (where `clamp` hits its max) with one `dbg eval`, and compare against the Figma specs. Fix the mismatches.
- **Responsive:** `crop` every section `--at 375,768,992,1200,1600`. Typical fixes:
  - header text wrapping (`white-space: nowrap`, smaller logo, hide secondary logos below 1200)
  - flex children that won't shrink (`min-width: 0`, and give the list `width: 100%` when its parent centers it)
  - videos that get too tall when stacked
  - nav wrapping at 992 once the real fonts load
- **Internal pages:** screenshot one internal page (e.g. `/rv-service`) to check that the header, nav and footer still work there.
- Report to the user:
  - what changed in which layer (Fix Priority)
  - the estimated values (anything you couldn't read from the mockup)
  - CMS work still open for them (new nodes, media-picker items)
- **Publish the CSS** when the user says it's ready: `npm run cms -- css push` (preview), then `--yes` after a yes. It waits up to 60 s for the public `<id>_default.css` to serve the new CSS. A "hasn't refreshed yet" failure means the CMS already has it and the CDN is slow, so don't restore. Then turn the live copy back on and your local copy off (`npm run css -- on "*assets.interactcp.com/<dealer>/css/*"`, `npm run css -- off home.css`; if you did use `stripPatterns`, remove the pattern from `.cssinjector.json` first) and check the site as visitors see it. `npm run css -- reset` puts your local copy back on.
- Commit when the user asks: `feat: style <site> homepage from mockup`.
