# Quickstart: validating the CMS Sync Tool

Run these against a real dealer build site on a dealer branch. Kehoe RV (`kehoe-rv`, `kehoerv.builds.interactrv.com`) has a known-good state, so it's a good first target. Command details are in [contracts/cli.md](contracts/cli.md); file and state rules are in [data-model.md](data-model.md).

## Prerequisites

1. `npm run dev` is running (it starts the debug Chrome on port 9222).
2. In that Chrome, open `https://www.interactcp.com/manage`, sign in once, and impersonate the dealer.
3. `npm run typecheck` passes.

## Scenarios

| # | Run | Expect | Covers |
|---|---|---|---|
| 1 | `npm run cms -- whoami` | Account and domains listed. The configured domain is marked as matching. Exit 0. | US5, FR-004 |
| 2 | Impersonate another dealer, run `whoami` | A mismatch naming both dealers. Exit 1. | US5, FR-004 |
| 3 | On a scratch branch with an empty `snippets/`: `npm run cms -- pull` | All snippets, `pages/home.html`, `styles/home.css` and `site/head.html` are written, plus `.cms-map.json`. Under 1 minute. | US1, FR-005, SC-001 |
| 4 | Immediately: `npm run cms -- diff` | Every file is `same`. | FR-007, SC-006 |
| 5 | Edit one snippet locally, then `pull` | That file is `skipped`, the rest are `same`/`pulled`. | FR-006 |
| 6 | `npm run cms -- pull page rv-service` | `snippets/pages/rv-service.html` is written and mapped. | FR-005a |
| 7 | `npm run cms -- push snippets/social-icons.html` (no `--yes`) | A `would-push` line with ID and line counts; the CMS is unchanged. | FR-008 |
| 8 | Same, with `--yes` | A backup in `debug/cms-backup/`, `pushed`, the homepage shows the change, under 15 s. | US2, FR-009/010, SC-002 |
| 9 | Edit the same snippet by hand in the CMS editor, then `push … --yes` again | `refused … remote`, nothing written. With `--force`, it publishes. | FR-008a |
| 10 | Add an `ImageRotator` item with `"assetId":null` locally, `push --yes` | `refused` with the asset ID reason; the CMS is unchanged. | FR-011 |
| 11 | `npm run cms -- restore <id> --yes` | The previous content is back, verified, and the map updated. | FR-012, SC-005 |
| 12 | Change one rule in `styles/home.css`, `npm run cms -- css push --yes` | Published, and `…_default.css` serves the new rule within 30 s. | US4, FR-013 |
| 13 | Add a comment to `snippets/site/head.html`, `head push --yes` | It appears in the homepage `<head>`. | US4, FR-013 |
| 14 | While `cms` runs, `npm run dbg -- screenshot` | The screenshot is of the dealer site, not the CMS tab. | FR-003 |
| 15 | `npm run dev`, `css -- list`, `dbg -- box body`, `clamp -- 24` | Unchanged behavior after the shared CDP move. | Constitution II |

Restore anything scenarios 8–13 changed on the real site, with `restore` or a final `push`, before finishing.
