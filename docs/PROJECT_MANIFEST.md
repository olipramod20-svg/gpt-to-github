# Project Manifest

This manifest tracks every file in the `chatgpt-code-to-cloud` repository (70 files total).

**Current Phase:** 8 of 8 — Final Integration, Security Audit & Release  
**Release Version:** 1.0.0 (Release Candidate)

| File Path | Purpose | Status | Phase |
| --- | --- | --- | --- |
| `public/favicon.svg` | Minimal SVG icon for browser tabs and bookmarks | Implemented | Phase 1 |
| `.env.example` | Placeholder env var template for GitHub App config (no secrets) | Implemented | Phase 4 |
| `.dev.vars.example` | Placeholder local Wrangler secrets template (no secrets) | Implemented | Phase 6 |
| `wrangler.toml` | Cloudflare Workers & D1 binding/environment configuration | Implemented | Phase 6 |
| `tsconfig.worker.json` | Strict TypeScript config for Cloudflare Worker backend | Implemented | Phase 6 |
| `worker/migrations/0001_initial.sql` | D1 schema migration for 10 metadata-only tables | Implemented | Phase 6 |
| `worker/src/types.ts` | Worker env, minimal D1 adapter, and DB record types | Implemented | Phase 6 |
| `worker/src/security.ts` | Session hashing, cookies (safe decoding), CSRF check, CORS allowlist, size guard, rate limiter | Hardened | Phase 6 / 8 |
| `worker/src/db.ts` | D1 data-access layer | Implemented | Phase 6 |
| `worker/src/validation.ts` | Zod request schemas for Worker API endpoints | Implemented | Phase 6 |
| `worker/src/index.ts` | Hono Worker router with defensive headers, auth, GitHub, CBP validate, plans, activity, settings | Hardened | Phase 6 / 8 |
| `worker/src/__tests__/worker.test.ts` | Vitest suite for Worker routes, auth, CSRF, CORS, rate limit, D1 SQL, idempotency, API client | Implemented (run locally) | Phase 6 |
| `server/githubConfig.ts` | Reusable server-side GitHub App config check, origin/CSRF, rate limit, and audit helpers | Implemented | Phase 4 |
| `src/components/Navigation.tsx` | Responsive desktop sidebar and Android-friendly mobile navigation tabs/drawer | Implemented | Phase 5 |
| `src/components/Placeholder.tsx` | Reusable status card component for dashboard sections | Implemented | Phase 1 |
| `src/lib/constants.ts` | Central constants for app name, version (`1.0.0`), protocol metadata, phase, and pipeline | Finalized | Phase 1 / 8 |
| `src/lib/api/client.ts` | Centralized typed frontend API client with explicit mockMode and 401/network handling | Implemented | Phase 6 |
| `src/lib/clipboard.ts` | Explicit user-triggered browser Clipboard API helper with manual-paste fallback | Implemented | Phase 5 |
| `src/lib/activity.ts` | Session-only activity metadata tracker (no source code or secrets stored) | Implemented | Phase 5 |
| `src/lib/errorGuidance.ts` | Safe error classifier and actionable user recovery guidance helper | Implemented | Phase 5 |
| `src/lib/__tests__/workflow.test.ts` | Vitest suite for clipboard, manual paste, publish preservation, mocked push, errors, and activity | Implemented (run locally) | Phase 5 |
| `src/lib/__tests__/e2eAcceptance.test.ts` | End-to-end mocked acceptance test for static sample site (`index.html`, `style.css`, `script.js`) | Implemented (run locally) | Phase 8 |
| `src/lib/cbp/types.ts` | CBP v1.0 types, interfaces, markers, validation limits, and `DuplicateBundleIdChecker` | Implemented | Phase 2 |
| `src/lib/cbp/errors.ts` | Structured CBP error codes, factory, and safe user-readable formatter | Implemented | Phase 2 |
| `src/lib/cbp/pathValidation.ts` | Strict file path validator rejecting traversal, secrets, keys, internals, and workflows | Implemented | Phase 2 |
| `src/lib/cbp/schemas.ts` | Zod schemas for CBP header, file entries, operations, patch instructions, and limits | Implemented | Phase 2 |
| `src/lib/cbp/parser.ts` | Strict delimiter-based CBP v1.0 parser with marker, encoding, and size checks | Implemented | Phase 2 |
| `src/lib/cbp/validator.ts` | High-level CBP package validation orchestrating parser, Zod, path safety, and duplicates | Implemented | Phase 2 |
| `src/lib/cbp/index.ts` | Public barrel export for `src/lib/cbp` | Implemented | Phase 2 |
| `src/lib/cbp/__tests__/cbp.test.ts` | Vitest suite covering 20 parser, validation, and security scenarios | Implemented (run locally) | Phase 2 |
| `src/lib/fileManager/types.ts` | Types for workspace snapshots, planned operations, conflicts, and change-plan lifecycle | Implemented | Phase 3 |
| `src/lib/fileManager/hash.ts` | Cross-environment SHA-256 hex digest helper using Web Crypto API | Implemented | Phase 3 |
| `src/lib/fileManager/safety.ts` | Workspace containment, symlink escape protection, and protected config file rules | Implemented | Phase 3 |
| `src/lib/fileManager/operations.ts` | Safe planner for `CREATE`, `REPLACE`, `APPEND`, `PATCH`, and `DELETE` | Implemented | Phase 3 |
| `src/lib/fileManager/planner.ts` | In-memory workspace factory, `prepareChangePlan`, `approveChangePlan`, and `cancelChangePlan` | Implemented | Phase 3 |
| `src/lib/fileManager/index.ts` | Public barrel export for `src/lib/fileManager` | Implemented | Phase 3 |
| `src/lib/fileManager/__tests__/fileManager.test.ts` | Vitest suite covering 16 file manager scenarios | Implemented (run locally) | Phase 3 |
| `src/lib/github/types.ts` | GitHub UI states, repository/branch types, commit request/result, and adapter interfaces | Implemented | Phase 4 |
| `src/lib/github/validation.ts` | Repository authorization, mismatch protection, safe path check, commit message builder | Implemented | Phase 4 |
| `src/lib/github/commitEngine.ts` | Applies approved `ChangePlan` via `GitHubApiAdapter` with SHA/hash conflict & duplicate checks | Implemented | Phase 4 |
| `src/lib/github/service.ts` | Browser-safe HTTP client targeting same-origin `/api/github/*` endpoints only | Implemented | Phase 4 |
| `src/lib/github/index.ts` | Public barrel export for `src/lib/github` | Implemented | Phase 4 |
| `src/lib/github/__tests__/github.test.ts` | Mocked Vitest suite covering 13 grouped GitHub integration and security scenarios | Implemented (run locally) | Phase 4 |
| `src/lib/deployment/types.ts` | Pipeline statuses, project detection, build/test, and deployment adapter interfaces | Implemented | Phase 7 |
| `src/lib/deployment/redact.ts` | Secret redaction utility for build/test logs and error messages | Implemented | Phase 7 |
| `src/lib/deployment/config.ts` | Server-side Cloudflare Pages config validator (`configuration_required` when missing) | Implemented | Phase 7 |
| `src/lib/deployment/projectDetector.ts` | Static HTML, Vite, React+Vite detector & build command safety validator | Implemented | Phase 7 |
| `src/lib/deployment/orchestrator.ts` | Full build/test/deploy pipeline orchestrator with idempotency and retry flags | Implemented | Phase 7 |
| `src/lib/deployment/index.ts` | Public barrel export for `src/lib/deployment` | Implemented | Phase 7 |
| `src/lib/deployment/__tests__/deployment.test.ts` | Mocked Vitest suite covering project detection, builds, tests, publish policy, deployment, retries, redaction | Implemented (run locally) | Phase 7 |
| `src/styles/global.css` | Responsive dark-theme styles including sidebar, mobile nav, overview, workflow, and activity | Implemented | Phase 5 |
| `src/App.tsx` | Full 7-tab dashboard wiring explicit clipboard paste, CBP validation, preview, approval, GitHub, activity, settings | Implemented | Phase 5 |
| `src/main.tsx` | React application bootstrap and stylesheet entry | Implemented | Phase 1 |
| `docs/ARCHITECTURE.md` | High-level pipeline architecture, input model, and security boundaries | Implemented | Phase 1 |
| `docs/CBP_PROTOCOL.md` | Exact implemented CBP v1.0 syntax, markers, fields, operations, limits, and path rules | Implemented | Phase 2 |
| `docs/FILE_OPERATIONS.md` | File manager operations, safety protections, SHA-256 hashing, and lifecycle documentation | Implemented | Phase 3 |
| `docs/GITHUB_SETUP.md` | GitHub App creation, minimum permissions, env vars, installation, and security guide | Implemented | Phase 4 |
| `docs/CLOUDFLARE_SETUP.md` | Cloudflare Workers, D1 creation, migrations, secrets, quotas, and security guide | Implemented | Phase 6 |
| `docs/BUILD_AND_DEPLOYMENT.md` | Supported project types, isolated CI builds, Cloudflare Pages setup, secrets, and limitations | Implemented | Phase 7 |
| `docs/PROJECT_MANIFEST.md` | Canonical inventory of repository files and statuses | Finalized | Phase 8 |
| `index.html` | HTML shell for the Vite React app | Implemented | Phase 1 |
| `package.json` | Project metadata (`1.0.0`), frontend/Worker/D1 scripts, and dependencies | Finalized | Phase 1 / 6 / 8 |
| `tsconfig.json` | Root TypeScript project references config | Implemented | Phase 1 |
| `tsconfig.app.json` | Strict TypeScript config for `src/` | Implemented | Phase 1 |
| `tsconfig.node.json` | Strict TypeScript config for Vite and Vitest configs | Implemented | Phase 1 |
| `vite.config.ts` | Vite build and dev server configuration | Implemented | Phase 1 |
| `vitest.config.ts` | Vitest config covering `src/` and `worker/src/` test suites | Implemented | Phase 6 |
| `.gitignore` | Excludes `node_modules`, `dist`, logs, editor files, and `.env` secrets | Implemented | Phase 1 |
| `README.md` | Project overview, stack, commands, docs links, security, and limitations | Finalized | Phase 8 |
| `PROJECT_STATUS.md` | Final release status, audit summary, cost audit, and verification limits | Finalized | Phase 8 |
