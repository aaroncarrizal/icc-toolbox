# Data Model: CMS Sync Tool

## CmsItem (read from the CMS, never stored whole)

| Field | Type | Notes |
|---|---|---|
| `id` | number | Umbraco content id, e.g. `529188` |
| `name` | string | Node name, e.g. `header`, `home`, `kehoerv.builds.interactrv.com` |
| `kind` | `"snippet" \| "page" \| "domain" \| "folder"` | Derived from position and fields: under `snippets` with a `content` field → snippet; a domain child with `bodyContent` → page; a root child → domain |
| `path` | string | Folder path under the domain's `snippets` node, e.g. `sections/home-hero` (snippets only) |
| `fields` | `Record<alias, string>` | Only the aliases the tool syncs (see FieldTarget) |

## FieldTarget: which alias goes to which file

| Item kind | Alias | Local file |
|---|---|---|
| snippet | `content` | `snippets/<path>/<name>.html` (top-level snippets: `snippets/<name>.html`) |
| snippet | `pageFooterScripts` (when non-empty) | `snippets/<path>/<name>-footer-scripts.html` |
| page | `bodyContent` | `snippets/pages/<name>.html` |
| page | `pageFooterScripts` (when non-empty) | `snippets/pages/<name>-footer-scripts.html` |
| domain | default-CSS alias (confirmed in T001) | `styles/home.css` |
| domain | head-HTML alias (confirmed in T001) | `snippets/site/head.html` |

Validation:
- Every local file maps to exactly one `(itemId, alias)`, and the reverse.
- Folder paths are kept, so two snippets with the same name in different folders never collide.

## SiteMap: `snippets/.cms-map.json` (committed)

```json
{
  "version": 1,
  "account": "Kehoe RV",
  "domain": { "id": 529126, "name": "kehoerv.builds.interactrv.com" },
  "pulledAt": "2026-11-24T22:10:00Z",
  "files": {
    "snippets/header/header.html": { "id": 529188, "name": "header", "alias": "content", "hash": "sha256:…" },
    "snippets/pages/home.html":    { "id": 529181, "name": "home",   "alias": "bodyContent", "hash": "sha256:…" },
    "styles/home.css":             { "id": 529126, "name": "kehoerv.builds.interactrv.com", "alias": "<css alias>", "hash": "sha256:…" }
  }
}
```

Rules:
- `hash` is the fingerprint of the **normalized** content (research §6) as of the last successful pull or push for that file.
- `push` and `restore` update `hash` only after verification passes.
- `pull` adds and updates entries. It never removes an entry for a local file that still exists.
- A different `account` or `domain.id` than the live identity → every command refuses (FR-004).

## SyncState (computed per file, never stored)

| State | Local hash vs map | CMS hash vs map |
|---|---|---|
| `unchanged` | equal | equal |
| `local` | differs | equal |
| `remote` | equal | differs |
| `both` | differs | differs |
| `unmapped` | file isn't in the map | — |

- `push` allows `local`, and `remote`/`both` only with `--force` (FR-008a).
- `pull` overwrites `remote`/`unchanged`, and `local`/`both` only with `--force` (FR-006).

## Backup: `debug/cms-backup/<id>-<alias>-<YYYYMMDDTHHmmssZ>.html` (gitignored)

The raw field value exactly as read from the CMS right before a write. A one-line header comment isn't added, so the file can be pushed back byte for byte. The item id and alias are in the file name. `restore <id>` picks the newest backup for that id unless a file is given.

## SessionIdentity (computed per run, rechecked before each write)

| Field | Source |
|---|---|
| `account` | The impersonated dealer name from the CMS header |
| `domains` | The account root's children `{id, name}` |
| `match` | The domain whose name equals the host of `.cssinjector.json` `url` (without `www.`) |

State transitions per write:

```
identity ok → backup written → write → re-read ok → render ok → map hash updated
   ↓ fail       ↓ fail          ↓ fail   ↓ fail        ↓ fail
 stop (nothing written)          report + restore hint, exit 1
```
