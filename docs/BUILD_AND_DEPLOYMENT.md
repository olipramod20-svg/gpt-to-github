# Build, Testing & Deployment Architecture

> **Status:** Implemented in Phase 7 (`src/lib/deployment/`). No untrusted repository code is ever executed inside Cloudflare Workers.

## Pipeline Stages

```text
CBP Package → Validation → User Approval → GitHub Commit
  → Project Detection → Isolated Build → Automated Tests
  → Deployment Eligibility → Cloudflare Pages Deployment → Published URL
```

## Supported vs. Unsupported Project Types

| Category | Detection Criteria | Build Command | Output Dir |
| --- | --- | --- | --- |
| **Static HTML/CSS/JS** | Root `index.html`, no `package.json` | None required | `.` |
| **Vite Static** | `package.json` with `vite` + `build` script | `npm run build` | `dist` |
| **React (Vite)** | `package.json` with `react` + `vite` + `build` script | `npm run build` | `dist` |
| **Unsupported** | Server-only apps, missing `index.html`/Vite config, invalid `package.json` | Rejected | — |

## Safe Build Isolation (Why Not Inside Workers?)

Cloudflare Workers run API requests in a lightweight runtime and **must never** execute arbitrary `npm` scripts or untrusted repository code.

- Builds and tests run in an **isolated external CI runner** (such as GitHub Actions with short timeouts, no production secrets, and ephemeral workspaces).
- `redactSecretsFromLogs` scrubs tokens, Bearer headers, private keys, and caller-provided secrets before storing/displaying logs.
- Missing test scripts report **`NO_TEST_SCRIPT` ("No test script configured")** — tests are never falsely marked passed.

## Cloudflare Pages Deployment Rules

Deployment runs **only** when **all** conditions hold:
1. CBP package has `PUBLISH: true`.
2. GitHub push succeeded (`GITHUB_PUSHED`).
3. Project type is supported and build command passes safety checks.
4. Build passed and automated tests passed (or reported `NO_TEST_SCRIPT`).
5. Deployment is authorized for the user/repository.
6. Server-side Cloudflare Pages secrets are configured:
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_API_TOKEN` (minimum Pages edit permission)
   - `CLOUDFLARE_PAGES_PROJECT`
   - Optional: `CLOUDFLARE_DEPLOYMENT_BRANCH`, `CLOUDFLARE_BUILD_COMMAND`, `CLOUDFLARE_OUTPUT_DIR`
7. No completed deployment already exists for the same `bundleId` (idempotency).

Never place Cloudflare API tokens in frontend code, `VITE_*` vars, or committed repository files.

## Free-Tier Limitations

- GitHub Actions and Cloudflare Pages both offer free tiers with usage limits (build minutes, deployments, bandwidth) — check current provider dashboards rather than assuming unlimited usage.
- Transient build/deployment failures are marked `retryable: true`; unauthorized or unsupported projects are never retried automatically.
