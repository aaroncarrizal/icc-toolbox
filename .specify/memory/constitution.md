# icc-toolbox Constitution

## Core Principles

### I. Tool Isolation

icc-toolbox is a single package holding several independent dev-cycle tools (CSS injector +
debug CLI, unit converters, and future image tools).

- Each tool MUST live in its own folder, `src/tools/<name>/`, with its own entry point, its own
  config file (if any) and its own section in AGENTS.md.
- A tool MAY import from `src/shared/`; a tool MUST NOT import from another tool's folder.
- Code needed by two or more tools MUST be moved into `src/shared/` rather than cross-imported.

Rationale: any tool can be added, changed, extracted or deleted without breaking the others.

### II. CLI-First via npm Scripts

- Every tool MUST be runnable as `npm run <script> -- <args>`, taking input from arguments/stdin
  and writing results to stdout and errors to stderr.
- Existing script names (`dev`, `css`, `dbg`, `clamp`, `vw`, `vh`, `build`, `start`, `typecheck`)
  are a stable interface: they MUST NOT be renamed, removed or change behavior without explicit
  approval from the maintainer.
- New tools SHOULD use a namespaced script prefix (e.g. `img:png`, `img:compress`).

Rationale: the maintainer and AI agents drive everything through these commands; AGENTS.md and
skills depend on them.

### III. Page-Level CDP Only

- Any code that talks to Chrome MUST connect only through `Cdp.connectToSite()` (or an already
  open `Cdp` session) — one page's own websocket.
- Browser-level websocket connections, Puppeteer-style auto-attach and `Target.*` calls are
  prohibited.
- Functions passed to `cdp.evaluate(fn, ...args)` MUST be fully self-contained (only their own
  parameters), since they are serialized and run inside the page.

Rationale: a browser-level connection attaches to the DevTools frontend and renders nested
DevTools; a page-level connection makes that failure structurally impossible.

### IV. Erasable TypeScript, No Build Step

- Source in `src/` MUST run directly on Node 24+ with no build step for day-to-day scripts.
- Only erasable syntax is allowed: no `enum`, no `namespace`, no constructor parameter
  properties.
- Relative imports MUST use an explicit `.ts` extension; type-only imports MUST use
  `import type`.

Rationale: zero-build edit-run loop; `npm run build` exists only for the distributable.

### V. Simplicity and Minimal Dependencies

- Prefer Node built-ins (`fetch`, `WebSocket`, `fs`, `path`) over packages.
- A new dependency MUST clearly earn its place (e.g. `sharp` for image encoding) and be noted in
  the feature's plan.
- No speculative abstractions: build what the current tool needs; extract to `src/shared/` only
  when a second tool actually needs it.

Rationale: one maintainer, small tools — fewer moving parts means faster fixes.

## Dealer-Site Work Constraints

- Fix priority for dealer sites is CSS → HTML → JS. JS injection is a last resort, opt-in via
  `"scripts": true`, and MUST be a guarded, idempotent IIFE that does not assume jQuery or the DOM.
- All CSS changes MUST go at the end of `styles/home.css`, start with the standard section
  comment, contain no other comments, no `@import`, use the brand color variables, keep selectors
  scoped to their section, and never underline links on hover unless asked.
- HTML changes are previewed with `dbg replace`/`dbg inner` before they reach the CMS.
- The toolbox writes to the CMS ONLY through `npm run cms`, and every write MUST:
  - require the explicit `--yes` flag (without it the command only previews);
  - confirm the impersonated dealer, the domain and the target item match the dealer branch's
    configured site, and refuse items changed in the CMS since the last pull unless forced;
  - save a backup of the item's previous content first, and verify the item and the rendered
    pages after writing.
- Agents MUST get the user's approval in the conversation before running any `npm run cms` write.
  No other code path (browser automation, ad-hoc scripts) may write to the CMS. Without the tool,
  hand the markup to the user instead.

Rationale: publishing by hand cost about an hour per build. Writes are allowed only behind the
safeguards above, so a wrong dealer, a stale copy or a broken macro is caught before or right
after the change, and can be undone.

## Development Workflow

- `master` is the toolbox (tools, skills, docs). Toolbox work happens on a feature branch and is
  merged into `master` only.
- Each dealer gets an independent branch cut from `master` (via `/set-up`) holding only that
  dealer's site work. Dealer branches MUST NOT be merged into `master` or each other, and
  dealer-specific work MUST NOT be committed to `master`.
- A dealer branch takes later `master` changes only when the maintainer explicitly asks for it
  (e.g. "rebase <dealer> on master"). It is never proposed or done automatically; by default a
  dealer branch keeps the toolbox version it was cut with. Rebase is preferred over merge, and only
  for branches that have not been pushed (or after confirming a force-push is wanted).
- `npm run typecheck` MUST pass before every commit.
- Every npm script touched by a change MUST be smoke-tested (run at least once) before the change
  is reported complete.
- One commit per task, with a conventional message (`feat:`, `fix:`, `refactor:`, `docs:`,
  `chore:`).
- File moves MUST use `git mv` so history is preserved.
- AGENTS.md is the runtime guidance file: it MUST be updated in the same change whenever folder
  structure, commands or config change.

## Governance

This constitution supersedes ad-hoc practice for icc-toolbox. Every spec, plan and review MUST
check compliance with the principles above; any deviation MUST be justified in the plan's
Complexity Tracking section.

- Amendments: edit this file via `/speckit-constitution`, include a Sync Impact Report, and
  commit separately with a `docs:` message.
- Versioning: MAJOR for removing or redefining a principle, MINOR for adding a principle or
  section or materially expanding guidance, PATCH for wording and clarifications.
- Runtime development guidance lives in `AGENTS.md`; where the two conflict, this constitution
  wins and AGENTS.md MUST be corrected.

**Version**: 1.3.0 | **Ratified**: 2026-10-05 | **Last Amended**: 2026-11-24
