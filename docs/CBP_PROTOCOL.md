# Code Bridge Package (CBP) Protocol — Specification (v1.0)

> **Status:** Implemented in Phase 2 (`src/lib/cbp/`). Parsing and validation run locally in the browser with no backend, persistence, or GitHub calls.

## Purpose

A Code Bridge Package (CBP) is an explicitly marked plain-text payload describing targeted file changes for a repository and branch. Ordinary chat text or unmarked payloads are rejected.

## Exact Delimiter Format

Every marker must appear on its own line (leading/trailing spaces on marker lines are ignored). No non-whitespace text is allowed outside `<<<CBP_PACKAGE_START>>>` and `<<<CBP_PACKAGE_END>>>`.

```text
<<<CBP_PACKAGE_START>>>
PROTOCOL: CBP
PROTOCOL_VERSION: 1.0
BUNDLE_ID: bundle-2026-001
PROJECT_ID: demo-project
PROJECT_NAME: Example Project
REPOSITORY: owner/repository
BRANCH: bridge-sync
PUBLISH: false

<<<CBP_FILE_START>>>
PATH: index.html
OPERATION: CREATE
<<<CBP_CONTENT_START>>>
<!doctype html>
<html>
  <body>
    <h1>Hello World</h1>
  </body>
</html>
<<<CBP_CONTENT_END>>>
<<<CBP_FILE_END>>>
<<<CBP_PACKAGE_END>>>
```

## Required Header Fields

All header fields must appear exactly once, before the first `<<<CBP_FILE_START>>>` marker. Unknown or duplicate keys are rejected.

| Field | Format & Rules |
| --- | --- |
| `PROTOCOL` | Must be exactly `CBP`. |
| `PROTOCOL_VERSION` | Supported versions: `1.0`. Unsupported versions are rejected. |
| `BUNDLE_ID` | Length 3–100; starts with alphanumeric; allows `A-Z a-z 0-9 . _ -`. |
| `PROJECT_ID` | Length 2–80; starts with alphanumeric; allows `A-Z a-z 0-9 . _ -`. |
| `PROJECT_NAME` | Length 1–120; no ASCII control characters. |
| `REPOSITORY` | Strict `owner/repository` format (max 200 chars; rejects `.`, `..`, and `.git` suffix). |
| `BRANCH` | Length 1–120; valid Git ref chars (`A-Z a-z 0-9 . _ / -`); rejects `..`, `//`, trailing `/` or `.`, and `.lock`. |
| `PUBLISH` | Strictly `"true"` or `"false"` (case-sensitive boolean string). |

## Supported File Operations

Each file entry is delimited by `<<<CBP_FILE_START>>>` and `<<<CBP_FILE_END>>>` and must contain exact `PATH` and `OPERATION` metadata fields. Duplicate file paths within a single package (case-insensitive) are rejected.

| Operation | Content Requirement |
| --- | --- |
| `CREATE` | Requires a `<<<CBP_CONTENT_START>>>` ... `<<<CBP_CONTENT_END>>>` block with non-empty content. |
| `REPLACE` | Requires a `<<<CBP_CONTENT_START>>>` ... `<<<CBP_CONTENT_END>>>` block with non-empty content. |
| `APPEND` | Requires a `<<<CBP_CONTENT_START>>>` ... `<<<CBP_CONTENT_END>>>` block with non-empty content. |
| `PATCH` | Requires a content block containing **exact** match and replace markers (see below). |
| `DELETE` | Must **not** include a content block. |

### `PATCH` Operation Format

```text
<<<CBP_FILE_START>>>
PATH: src/example.ts
OPERATION: PATCH
<<<CBP_CONTENT_START>>>
<<<CBP_MATCH_START>>>
export const oldName = true;
<<<CBP_MATCH_END>>>
<<<CBP_REPLACE_START>>>
export const newName = true;
<<<CBP_REPLACE_END>>>
<<<CBP_CONTENT_END>>>
<<<CBP_FILE_END>>>
```

- Markers must appear in exact order: `MATCH_START`, `MATCH_END`, `REPLACE_START`, `REPLACE_END`.
- The `MATCH` block must be non-empty.
- The `REPLACE` block may be empty (to delete matched text).
- No stray non-whitespace lines are allowed outside the `MATCH` and `REPLACE` blocks.

## Validation Limits

| Limit | Value |
| --- | --- |
| Max package size | `512 KiB` (524,288 UTF-8 bytes) |
| Max files per package | `50` |
| Max single file content size | `200 KiB` (204,800 UTF-8 bytes) |
| Max file path length | `260` characters |

## Path Safety Rules

Every file path is treated as untrusted input and validated strictly:

- Must be relative to the repository root using forward slashes (`/`) only.
- Rejects leading `/`, Windows drive letters (`C:`), `~`, backslashes (`\`), `//`, `.`, and `..` traversal.
- Rejects trailing `/` (directories) and control characters.
- Rejects `.env` / `.env.*`, private keys (`.pem`, `.key`, `.p12`, `.pfx`, `id_rsa`, `id_ed25519`, etc.), credentials/secrets files, `.npmrc`, `.pypirc`, `.netrc`.
- Rejects `.git` internals, `node_modules`, build/cache directories (`dist`, `dist-ssr`, `build`, `out`, `.next`, `.nuxt`, `.output`, `.cache`, `coverage`, `.vitest`, `.turbo`), and `.github/workflows`.
- Duplicate bundle ID persistence is **not** implemented in Phase 2; `DuplicateBundleIdChecker` is exposed as a future extension interface.
