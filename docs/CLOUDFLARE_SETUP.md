# Cloudflare Workers & D1 Setup Guide

> **Status:** Phase 6 implements the Hono Worker backend (`worker/src/`), D1 initial schema migration (`worker/migrations/0001_initial.sql`), Wrangler configuration (`wrangler.toml`), `.dev.vars.example`, centralized frontend API client (`src/lib/api/client.ts`), and mocked Vitest tests. The Worker has **not** been deployed live yet.

## 1. Prerequisites

- A free Cloudflare account (Workers + D1 free tiers).
- **Node.js 18+** and **npm 9+**.
- Authenticate Wrangler locally:
  ```bash
  npx wrangler login
  ```

## 2. Create the D1 Database

```bash
npx wrangler d1 create chatgpt-code-to-cloud-db
```

Copy the returned `database_id` into `wrangler.toml` under `[[d1_databases]]` (replacing `REPLACE_WITH_D1_DATABASE_ID`).

## 3. Apply D1 Migrations

```bash
# Local D1 database (development)
npm run db:migrate:local

# Remote D1 database (production)
npm run db:migrate:remote
```

Migration `0001_initial.sql` creates metadata-only tables (`schema_migrations`, `users`, `sessions`, `github_installations`, `authorized_repositories`, `processed_bundles`, `operation_metadata`, `activity_records`, `deployment_metadata`, `user_settings`) with primary keys, foreign keys, unique constraints, and indexes. **No private keys, plaintext tokens, or full source code are stored in D1.**

## 4. Configure Secrets & Environment Variables

For local development, copy `.dev.vars.example` to `.dev.vars` (gitignored):

```bash
cp .dev.vars.example .dev.vars
```

For production, set secrets using Wrangler (never commit them to Git or `wrangler.toml`):

```bash
npx wrangler secret put SESSION_SECRET
npx wrangler secret put GITHUB_APP_ID
npx wrangler secret put GITHUB_APP_PRIVATE_KEY
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GITHUB_CALLBACK_URL
```

Update `ALLOWED_ORIGIN` in `wrangler.toml` to your exact HTTPS frontend origin.

## 5. Local Development & Deployment

```bash
# Run frontend dev server
npm run dev

# Run Cloudflare Worker locally (separate terminal)
npm run worker:dev

# Typecheck frontend & Worker
npm run typecheck
npm run worker:typecheck

# Run tests
npm test

# Build frontend & deploy Worker
npm run build
npm run worker:deploy
```

## 6. Free-Tier Considerations & Limitations

- Cloudflare Workers and D1 include generous free tiers, **not** unlimited usage. Review current Cloudflare Workers & D1 pricing/quotas in your Cloudflare dashboard before scaling.
- Session rate limiting in `worker/src/security.ts` is isolate-local (in memory); for strict global limits across regions, add Cloudflare Rate Limiting or Durable Objects in a later hardening pass.
- Do not assume live GitHub login or deployment works until real provider credentials, OAuth callback handling, and deployment endpoints (Phase 7) are configured and deployed.

## 7. Security Requirements

- Always serve production traffic over **HTTPS** so `HttpOnly; SameSite=Lax; Secure` cookies are enforced.
- Keep `ALLOWED_ORIGIN` strict (never `*` with credentials).
- Require `X-CSRF-Token` on state-changing routes (`POST /api/auth/logout`, `POST /api/plans/metadata`, `PUT /api/settings`).
- Never store session secrets, private keys, or tokens in `localStorage` or frontend bundles.
