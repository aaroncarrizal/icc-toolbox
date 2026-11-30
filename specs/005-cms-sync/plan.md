# Implementation Plan: CMS Sync Tool

**Branch**: `005-cms-sync` | **Date**: 2026-11-24 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/005-cms-sync/spec.md`

## Summary

New tool `src/tools/cms/`, run as `npm run cms -- <whoami|tree|pull|diff|push|restore|css|head> …`. It reads and publishes CMS snippets, pages, the dealer CSS and the site head HTML. It works through the user's existing CMS sign-in in the injector's debug Chrome: one CMS tab, reached over that tab's own page websocket, with requests made by `fetch` inside the Umbraco iframe. Writes happen only with `--yes`, after an identity check, a remote-change check and lint. A backup is written first, then each write is verified by re-reading the item and checking the homepage and `/contact-us` for macro errors. A committed map (`snippets/.cms-map.json`) links files to CMS items and stores fingerprints for diff and conflict detection.

The save mechanism is confirmed by spike T001: replay the captured save request, falling back to driving the editor in one in-page call ([research.md](research.md) §3).

## Technical Context

**Language/Version**: TypeScript (erasable syntax) run directly on Node 24+ (local: v26.9.0)

**Primary Dependencies**: `commander` (already installed). Node built-ins: `fetch`, `WebSocket`, `node:crypto` (SHA-256), `node:fs/promises`, `node:path`. **No new dependency.**

**Storage**:
- Local files: `snippets/**`, `styles/home.css`, `snippets/site/head.html`
- `snippets/.cms-map.json` (committed)
- `debug/cms-backup/*` (gitignored)

**Testing**: No automated suite (project convention). `npm run typecheck` plus the [quickstart.md](quickstart.md) scenarios against a real build site.

**Target Platform**: Windows/macOS developer machine with the injector's debug Chrome (port 9222)

**Project Type**: CLI tool inside the icc-toolbox package

**Performance Goals**:
- Full pull (about 20 snippets, home, CSS, head) in under 60 s (SC-001)
- One verified publish in under 15 s (SC-002)

**Constraints**:
- Page-level CDP only
- No credentials in Node
- Writes only with `--yes`
- Identity rechecked before every write
- Basic Auth sent only to the dealer site's origin

**Scale/Scope**: About 20–40 items per dealer, one dealer per run. About 7 tool files plus 1 moved shared file.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I. Tool Isolation | New `src/tools/cms/`. It needs the `Cdp` client, so `css-injector/cdp.ts` moves to `src/shared/cdp.ts` (`git mv`) and both tools import it from there. No cross-tool imports. | ✅ Pass |
| II. CLI-First via npm Scripts | One new script, `cms`, with subcommands (maintainer decision). Existing scripts keep their behavior, re-smoke-tested after the shared move (quickstart #15). | ✅ Pass |
| III. Page-Level CDP Only | Connects to the CMS tab's own page websocket. A missing tab is opened with `PUT /json/new` (HTTP, as `getOrCreatePage` already does). No `Target.*`. All `evaluate` functions are self-contained. | ✅ Pass |
| IV. Erasable TS, No Build Step | `node src/tools/cms/index.ts`; `.ts` imports, `import type`, no enums or parameter properties. | ✅ Pass |
| V. Simplicity / Minimal Deps | No new dependency. Regex lint and line-based normalization instead of an HTML parser. Fallback save reuses the proven editor flow. | ✅ Pass |
| Dealer-Site Work Constraints: *"the toolbox never edits the CMS directly"* | Amended in constitution v1.3.0: CMS writes only through `npm run cms` with `--yes`, identity and remote-change checks, a backup first and verification after. This design implements exactly that. | ✅ Pass (v1.3.0) |
| Workflow | Feature branch; typecheck before each commit; every touched script smoke-tested; AGENTS.md, README and the `start-build` skill updated in the same change. | ✅ Pass |

**Gate result:** ✅ passes. The CMS-write conflict was resolved by the constitution v1.3.0 amendment (2026-11-24).

**Post-design re-check:** ✅ unchanged. The design adds only the shared CDP move and the `cms` folder, and the conflict above remains the single item to resolve.

## Project Structure

### Documentation (this feature)

```text
specs/005-cms-sync/
├── proposal.md          # Original proposal (input)
├── spec.md              # Feature spec + clarifications
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1 validation scenarios
├── contracts/cli.md     # Phase 1 command contract
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
src/
├── shared/
│   ├── image-files.ts
│   └── cdp.ts                # MOVED from tools/css-injector/cdp.ts (git mv); pickSitePage skips interactcp.com tabs
└── tools/
    ├── css-injector/         # imports ../../shared/cdp.ts (index, chrome, injector, dbg, css-cli, console-log)
    └── cms/
        ├── index.ts          # commander: whoami / tree / pull [page] / diff / push [page] / restore / css / head
        ├── session.ts        # find or open the CMS tab; Cdp connect; iframe fetch helper; identity read and recheck
        ├── api.ts            # GetNodes / GetById (strip )]}'), field get, save (PostSave replay, research §3)
        ├── map.ts            # .cms-map.json read/write; FieldTarget path rules; normalize + SHA-256; SyncState
        ├── lint.ts           # ImageRotator assetId check; block-inside-<a> check
        ├── verify.ts         # re-read + macro count; render check (homepage, /contact-us, page); public CSS check
        └── backup.ts         # write, list, newest-for-id
```

**Structure Decision:** a single-project CLI, following the existing `src/tools/<name>/` layout. The only shared extraction is `cdp.ts`, because a second tool now needs it (constitution I and V).

## Implementation Phases (for /speckit-tasks)

1. **T000 Constitution amendment**: done (v1.3.0). Still to do: update the "never edits the CMS" lines in the content-migration, custom-forms and kenect-reviews skills.
2. **T001 Spike** (no code merged): capture a manual Save and publish with the CDP `Network` domain, and read the domain node's aliases. Record the results in research.md §3/§4.
3. **Shared CDP move:** `git mv` cdp.ts, fix the imports, skip CMS tabs in `pickSitePage`, smoke-test `dev`/`css`/`dbg`.
4. **Read path (US5, US1, US3):** session + identity (`whoami`), `tree`, `pull` (+ `page`), map + fingerprints, `diff`.
5. **Write path (US2):** lint, backup, save, verify, `push` (+ `page`), `restore`.
6. **Domain fields (US4):** `css pull/push` with the public stylesheet check, `head pull/push`.
7. **Docs:** an AGENTS.md "CMS Sync" section and Architecture tree, a README tools section, and `start-build` steps 1 and 6 rewritten to use `cms`.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Constitution: *"the toolbox never edits the CMS directly"* | The feature's purpose (spec US2 and US4) is to publish to the CMS without screenshots and slow browser driving | Keeping hand-off-only means every build keeps an hour of manual pasting and browser automation (the measured Kehoe RV baseline). The risk is controlled instead: `--yes` only, identity rechecks, remote-change refusal, backups and post-write verification. The amendment records these as the rule. |
