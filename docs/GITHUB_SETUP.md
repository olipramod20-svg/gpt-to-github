# GitHub App Setup & Security Guide

ChatGPT Code-to-Cloud Bridge (CBP) uses a **GitHub App** with **server-side token handling** and least-privilege repository permissions. It does **not** require a paid GitHub plan.

> **Status:** Phase 4 provides the GitHub integration engine (`src/lib/github/`), server configuration/security helpers (`server/githubConfig.ts`), `.env.example`, mocked Vitest tests, and UI states. Until a backend proxy implementing `/api/github/*` is deployed with real GitHub App credentials, the UI stays honestly in **Not connected / Configuration required** mode.

## 1. Create a GitHub App

1. Sign in to GitHub and navigate to **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Fill in:
   - **GitHub App name:** e.g., `chatgpt-code-to-cloud-bridge`
   - **Homepage URL:** your deployed or local app URL
   - **Callback URL:** `http://localhost:5173/api/github/auth/callback` (update for production HTTPS)
   - Enable **Request user authorization (OAuth) during installation** if using user-scoped selection.
3. Under **Repository permissions**, grant **minimum required access**:
   - **Metadata:** `Read-only` (required)
   - **Contents:** `Read and write` (required to read SHAs/files and commit approved changes)
   - Do **not** grant admin, workflows, secrets, or organization-wide permissions unless explicitly required in a future phase.
4. Generate and download a **private key (`.pem`)** and store it securely on the server only.
5. Copy the **App ID**, **Client ID**, and generate a **Client Secret**.

## 2. Environment Variables

Copy `.env.example` to `.env` (which is ignored by `.gitignore`) on your backend server and populate:

| Variable | Purpose |
| --- | --- |
| `GITHUB_APP_ID` | Numeric GitHub App ID |
| `GITHUB_APP_PRIVATE_KEY` | Server-only PEM private key |
| `GITHUB_CLIENT_ID` | GitHub App OAuth Client ID |
| `GITHUB_CLIENT_SECRET` | Server-only OAuth Client Secret |
| `GITHUB_CALLBACK_URL` | Exact callback URL configured in the GitHub App |
| `SESSION_SECRET` | Random secret for HTTP-only session signing |
| `ALLOWED_ORIGIN` | Allowed frontend origin (exact match check) |
| `GITHUB_ALLOWED_REPOS` | Optional comma-separated allowlist (`owner/repo-a,owner/repo-b`) |

**Never** place these values in `VITE_*` variables, frontend source files, or `localStorage`.

## 3. Install & Authorize Repositories

1. Install the GitHub App on your personal account or organization.
2. Choose **Only select repositories** and pick only the repositories you want CBP to access.
3. Verify the Bridge defaults to the **`bridge-sync`** branch instead of pushing directly to `main`.

## 4. Commit & Conflict Policy

- Only an explicitly **APPROVED** Phase 3 `ChangePlan` with explicit user target confirmation can be committed.
- A CBP package **cannot** silently override the repository selected by the user.
- Commit messages automatically include the project ID, project name, and bundle ID.
- Remote file hashes and SHAs are checked before writing; unexpected remote modifications produce a `CONFLICT` instead of overwriting silently.
- Duplicate bundle IDs are blocked via the `BundleIdStore` interface (persistent storage belongs to a later phase).

## 5. Security Considerations & Remaining Limitations

- All GitHub API calls must be proxied server-side (`/api/github/*`) using HTTP-only, `SameSite` session cookies.
- Origin validation, CSRF token generation/verification, in-memory rate limiting, and credential-free audit logging helpers are implemented in `server/githubConfig.ts`.
- **Remaining Limitation:** A full HTTP backend server entrypoint (e.g., Node/Express/Cloudflare Worker) and persistent database for sessions/bundle IDs are not yet bundled in this static frontend phase.
