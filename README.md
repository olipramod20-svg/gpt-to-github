# ChatGPT Code-to-Cloud Bridge (CBP)

**Version:** 1.0.0 (Release Candidate — Phase 8 of 8)  
**Protocol:** Code Bridge Package (CBP) v1.0

ChatGPT Code-to-Cloud Bridge lets you paste an explicitly marked Code Bridge Package (CBP) from ChatGPT into a responsive dark-mode dashboard (desktop & Android), validate every file and path safely, preview and approve changes, commit to an authorized GitHub repository/branch, run isolated build & test detection, and deploy supported static websites to Cloudflare Pages.

> **Honest status note:** All 8 architecture phases are implemented in source code. External services (GitHub App, isolated CI runner, Cloudflare Workers + D1 + Pages) require your own account credentials before live pushes or deployments can occur. No live URL is claimed as deployed.

## Architecture Pipeline

`ChatGPT → Clipboard / Manual Paste → CBP Parser → Validation → File Manager Preview → Explicit Approval → GitHub Repository/Branch Commit → Project Detection → Isolated Build/Test → Deployment Eligibility → Cloudflare Pages → Published URL → Activity History`

## Stack & Free-Tier Focus ($0 Starting Budget)

- **Frontend:** React 18, TypeScript (strict), Vite 5, Zod (deployable on Cloudflare Pages Free tier)
- **Backend API:** Cloudflare Workers, TypeScript, Hono, Zod (no arbitrary code execution inside Workers)
- **Database:** Cloudflare D1 (metadata-only 10-table SQL schema — no source code, private keys, or tokens stored)
- **Testing:** Vitest (`jsdom` + mocked Worker/GitHub/deployment suites)
- **No paid AI APIs or browser extensions required.** Usage is subject to current Cloudflare and GitHub free-tier quotas (not unlimited).

## Local Development & Verification Commands

```bash
npm install
npm run dev               # Start Vite frontend dev server
npm run typecheck         # Strict TypeScript check (src/ and configs)
npm run worker:typecheck  # Strict TypeScript check (worker/src/)
npm test                  # Run full Vitest suite (unit + mocked E2E)
npm run build             # Production frontend build -> dist/
npm run worker:dev        # Start local Cloudflare Worker via Wrangler
npm run db:migrate:local  # Apply D1 migration locally
npm run db:migrate:remote # Apply D1 migration to production D1
npm run worker:deploy     # Deploy Worker via Wrangler
```

## Documentation

- `docs/PROJECT_MANIFEST.md` — Complete 70-file repository inventory
- `PROJECT_STATUS.md` — Release status, security audit summary, and limitations
- `docs/ARCHITECTURE.md` — Pipeline architecture and security boundaries
- `docs/CBP_PROTOCOL.md` — CBP v1.0 syntax, delimiters, limits, and path rules
- `docs/FILE_OPERATIONS.md` — Safe change-plan operations and SHA-256 hashing
- `docs/GITHUB_SETUP.md` — GitHub App setup, minimum permissions, and env vars
- `docs/CLOUDFLARE_SETUP.md` — Workers, D1 database, migrations, secrets, and quotas
- `docs/BUILD_AND_DEPLOYMENT.md` — Supported project types, isolated CI builds, and Cloudflare Pages setup

## Required External Secrets (Server-Side Only)

Copy `.env.example` / `.dev.vars.example` locally (never commit real secrets):

- **GitHub App:** `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`
- **Auth & CORS:** `SESSION_SECRET`, `ALLOWED_ORIGIN`
- **Cloudflare Pages:** `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_PAGES_PROJECT`

## Supported Deployment Project Types

- `static-html` (`index.html` static sites)
- `vite-static` (Vite static sites)
- `react-vite` (React apps built with Vite)

Unrecognized projects are rejected as `UNSUPPORTED_PROJECT`. Missing test scripts are explicitly reported as `NO_TEST_SCRIPT` (never falsely marked passed).

## Security Highlights & Limitations

- Strict path validation blocks traversal, secrets, `.env*`, keys, `.git`, `node_modules`, build dirs, and `.github/workflows`.
- `parseSessionCookie` safely rejects malformed percent-encoding instead of throwing `500`.
- Worker `/api/*` enforces CORS allowlist, CSRF tokens (constant-time check), request size limits (600 KiB), in-memory rate limiting, and defensive headers (`X-Content-Type-Options`, `Referrer-Policy`, `Cache-Control: no-store`).
- **Known limitation:** In-memory rate limiting is per-isolate (not globally distributed). Production deployments should configure Cloudflare WAF/rate-limiting rules and an external isolated CI runner (e.g., GitHub Actions) for builds/tests.
- **Offline sandbox note:** `npm install`, `typecheck`, `worker:typecheck`, `test`, and `build` could not be executed in the offline authoring sandbox; run them locally after installing dependencies.
