# Project File Manager & Safe File Operations

> **Status:** Implemented in Phase 3 (`src/lib/fileManager/`). Prepares and previews safe, in-memory change plans only. Does **not** write files to disk, push to GitHub, or deploy.

## Supported Operations

| Operation | Precondition | Result | Conflict / Rejection |
| --- | --- | --- | --- |
| `CREATE` | Target file must **not** exist | Prepares new file content | `FILE_ALREADY_EXISTS` if present |
| `REPLACE` | Target file must exist | Replaces full file contents | `FILE_NOT_FOUND` if missing |
| `APPEND` | Target file must exist | Appends content to end of file | `FILE_NOT_FOUND` if missing |
| `PATCH` | Target file must exist and match **exactly once** | Replaces unique matched section | `FILE_NOT_FOUND`, `PATCH_TARGET_NOT_FOUND`, or `PATCH_TARGET_AMBIGUOUS` |
| `DELETE` | Target file must exist | Marks file for removal with warning | `FILE_NOT_FOUND` if missing |

## Security & Workspace Safety

- Reuses Phase 2 CBP path validation (rejects absolute paths, backslashes, `..` traversal, `.env`/secret files, private keys, `.git`, `node_modules`, build output directories, and `.github/workflows`).
- Verifies workspace containment against the configured `rootPath`.
- Rejects operations targeting symbolic links (`isSymlink`) or symlink targets escaping the workspace root.
- Protects critical configuration files from accidental modification (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `tsconfig*.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`, `.gitmodules`, `.npmrc`, `.env*`, plus optional caller-specified `protectedPaths`).
- Rejects duplicate operations on the same normalized file path within a single package.
- Never executes submitted source code or shell commands.

## Change Plan & Hashing

Every `PlannedFileOperation` records:
- `bundleId` and `projectId`
- `path` and `operation`
- `exists` (`true` / `false`)
- `previousHash` (SHA-256 hex via Web Crypto, when existing)
- `newHash` (SHA-256 hex via Web Crypto, when new/updated)
- `status` (`READY`, `CONFLICT`, or `REJECTED`)
- `canPrepare`, `conflict`, and `warnings`

## Lifecycle States

The UI and planner clearly distinguish:
1. **Parsed** — CBP package markers and fields extracted.
2. **Validated** — Zod schemas, encoding, limits, and path rules passed.
3. **Prepared** — In-memory `ChangePlan` built against workspace snapshot.
4. **Approved** — User approved a conflict-free `ChangePlan` in memory (`applied: false`).
5. **Applied** — **None (0 files written)** in Phase 3. Real GitHub delivery belongs to Phase 4.
