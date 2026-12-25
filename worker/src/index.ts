import { Hono } from 'hono';
import { loadGitHubServerConfig } from '../../server/githubConfig';
import { parseAndValidateCbpPackage } from '../../src/lib/cbp';
import {
  findActiveSession,
  getBundleStatus,
  getUserSettings,
  insertProcessedBundleMetadata,
  listAuthorizedRepositoriesForUser,
  listUserActivity,
  pingDatabase,
  revokeSessionById,
  upsertUserSettings,
} from './db';
import {
  clearSessionCookie,
  constantTimeEqual,
  createWorkerRateLimiter,
  CSRF_HEADER_NAME,
  generateOpaqueToken,
  hashSessionToken,
  isOriginAllowed,
  MAX_REQUEST_BYTES,
  parseSessionCookie,
} from './security';
import type { SessionRecord, WorkerEnv } from './types';
import {
  cbpValidateRequestSchema,
  changePlanMetadataSchema,
  userSettingsUpdateSchema,
} from './validation';

export interface CreateWorkerAppOptions {
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function createWorkerApp(options: CreateWorkerAppOptions = {}) {
  const app = new Hono<{ Bindings: WorkerEnv }>();
  const checkRateLimit = createWorkerRateLimiter(
    options.rateLimitMax ?? 60,
    options.rateLimitWindowMs ?? 60_000
  );

  // Strict CORS allowlist, origin validation, request size limit, and rate limiting
  app.use('/api/*', async (c, next) => {
    const env = c.env ?? {};
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Cache-Control', 'no-store');
    const origin = c.req.header('origin');

    if (origin && !isOriginAllowed(origin, env.ALLOWED_ORIGIN)) {
      return c.json(
        { error: 'ORIGIN_FORBIDDEN', message: 'Request origin is not allowed.' },
        403
      );
    }

    if (origin) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
      c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      c.header('Vary', 'Origin');
    }

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    const contentLengthHeader = c.req.header('content-length');
    if (contentLengthHeader) {
      const parsedLength = Number(contentLengthHeader);
      if (Number.isFinite(parsedLength) && parsedLength > MAX_REQUEST_BYTES) {
        return c.json(
          { error: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds maximum size.' },
          413
        );
      }
    }

    const clientIp = c.req.header('cf-connecting-ip') ?? 'local';
    const rl = checkRateLimit(`${clientIp}:${c.req.path}`);
    if (!rl.allowed) {
      return c.json(
        { error: 'RATE_LIMITED', message: 'Too many requests. Please retry shortly.' },
        429
      );
    }

    await next();
  });

  app.onError((_err, c) => {
    // Never leak stack traces, tokens, or source code in API error responses.
    return c.json(
      { error: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' },
      500
    );
  });

  async function requireSession(
    c: { env: WorkerEnv; req: { header: (name: string) => string | undefined } }
  ): Promise<{ session: SessionRecord } | { error: Response }> {
    const db = c.env?.DB;
    if (!db) {
      return {
        error: new Response(
          JSON.stringify({
            error: 'DATABASE_NOT_CONFIGURED',
            message: 'D1 database binding is not configured.',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        ),
      };
    }

    const token = parseSessionCookie(c.req.header('cookie'));
    if (!token) {
      return {
        error: new Response(
          JSON.stringify({
            error: 'UNAUTHORIZED',
            message: 'Authentication required.',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        ),
      };
    }

    const tokenHash = await hashSessionToken(token);
    const session = await findActiveSession(db, tokenHash);
    if (!session) {
      return {
        error: new Response(
          JSON.stringify({
            error: 'SESSION_EXPIRED',
            message: 'Session is invalid, expired, or revoked.',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        ),
      };
    }

    return { session };
  }

  function verifyCsrf(
    session: SessionRecord,
    csrfHeader: string | undefined
  ): boolean {
    return constantTimeEqual(session.csrfToken, csrfHeader);
  }

  // 1. Health status
  app.get('/api/health', async (c) => {
    const dbOk = await pingDatabase(c.env?.DB);
    const ghConfig = loadGitHubServerConfig({
      GITHUB_APP_ID: c.env?.GITHUB_APP_ID,
      GITHUB_APP_PRIVATE_KEY: c.env?.GITHUB_APP_PRIVATE_KEY,
      GITHUB_CLIENT_ID: c.env?.GITHUB_CLIENT_ID,
      GITHUB_CLIENT_SECRET: c.env?.GITHUB_CLIENT_SECRET,
      GITHUB_CALLBACK_URL: c.env?.GITHUB_CALLBACK_URL,
      SESSION_SECRET: c.env?.SESSION_SECRET,
      ALLOWED_ORIGIN: c.env?.ALLOWED_ORIGIN,
    });

    return c.json({
      ok: true,
      service: 'chatgpt-code-to-cloud-api',
      environment: c.env?.ENVIRONMENT ?? 'unknown',
      database: dbOk ? 'connected' : 'not_configured',
      githubConfigured: ghConfig.configured,
      timestamp: new Date().toISOString(),
    });
  });

  // 2. Auth / session status
  app.get('/api/auth/status', async (c) => {
    if (!c.env?.SESSION_SECRET) {
      return c.json({
        configured: false,
        authenticated: false,
        state: 'configuration_required',
        message: 'SESSION_SECRET is not configured on the Worker.',
      });
    }

    if (!c.env?.DB) {
      return c.json({
        configured: false,
        authenticated: false,
        state: 'configuration_required',
        message: 'D1 database binding (DB) is not configured.',
      });
    }

    const token = parseSessionCookie(c.req.header('cookie'));
    if (!token) {
      return c.json({
        configured: true,
        authenticated: false,
        state: 'unauthenticated',
      });
    }

    const session = await findActiveSession(c.env.DB, await hashSessionToken(token));
    if (!session) {
      return c.json({
        configured: true,
        authenticated: false,
        state: 'session_expired',
      });
    }

    return c.json({
      configured: true,
      authenticated: true,
      state: 'authenticated',
      userLogin: session.login,
      expiresAt: session.expiresAt,
      csrfToken: session.csrfToken,
    });
  });

  // 3. Logout & session revocation (CSRF protected)
  app.post('/api/auth/logout', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    if (!verifyCsrf(auth.session, c.req.header(CSRF_HEADER_NAME))) {
      return c.json({ error: 'CSRF_INVALID', message: 'Invalid CSRF token.' }, 403);
    }

    await revokeSessionById(c.env.DB!, auth.session.id);
    const isProd = c.env?.ENVIRONMENT === 'production';
    c.header('Set-Cookie', clearSessionCookie(isProd));
    return c.json({ ok: true, state: 'logged_out' });
  });

  // 4. GitHub connection status
  app.get('/api/github/status', async (c) => {
    const ghConfig = loadGitHubServerConfig({
      GITHUB_APP_ID: c.env?.GITHUB_APP_ID,
      GITHUB_APP_PRIVATE_KEY: c.env?.GITHUB_APP_PRIVATE_KEY,
      GITHUB_CLIENT_ID: c.env?.GITHUB_CLIENT_ID,
      GITHUB_CLIENT_SECRET: c.env?.GITHUB_CLIENT_SECRET,
      GITHUB_CALLBACK_URL: c.env?.GITHUB_CALLBACK_URL,
      SESSION_SECRET: c.env?.SESSION_SECRET,
      ALLOWED_ORIGIN: c.env?.ALLOWED_ORIGIN,
    });

    if (!ghConfig.configured) {
      return c.json({
        configured: false,
        connected: false,
        state: 'configuration_required',
        missingEnvVars: ghConfig.missingEnvVars,
        message: 'GitHub App credentials are not configured on the Worker yet.',
      });
    }

    const token = parseSessionCookie(c.req.header('cookie'));
    if (!token || !c.env?.DB) {
      return c.json({
        configured: true,
        connected: false,
        state: 'not_connected',
      });
    }

    const session = await findActiveSession(c.env.DB, await hashSessionToken(token));
    if (!session) {
      return c.json({
        configured: true,
        connected: false,
        state: 'not_connected',
      });
    }

    return c.json({
      configured: true,
      connected: true,
      state: 'connected',
      accountLogin: session.login,
    });
  });

  // Helpers for GitHub App JWT -> installation access token (works with both PKCS#1 & PKCS#8 keys)
function b64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function derLen(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}
function derWrap(tag: number, body: Uint8Array): Uint8Array {
  const l = derLen(body.length);
  const out = new Uint8Array(1 + l.length + body.length);
  out[0] = tag;
  out.set(l, 1);
  out.set(body, 1 + l.length);
  return out;
}
function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const algId = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
  const oct = derWrap(0x04, pkcs1);
  const total = new Uint8Array(version.length + algId.length + oct.length);
  total.set(version, 0);
  total.set(algId, version.length);
  total.set(oct, version.length + algId.length);
  return derWrap(0x30, total);
}
function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
async function getInstallationToken(env: WorkerEnv, accountLogin: string): Promise<string> {
  const appId = env.GITHUB_APP_ID?.trim();
  const rawPem = env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (!appId || !rawPem) throw new Error('GitHub App credentials are missing on the Worker.');
  const isPkcs1 = rawPem.includes('BEGIN RSA PRIVATE KEY');
  const cleanB64 = rawPem.replace(/-----BEGIN[^-]+-----|-----END[^-]+-----|\s+/g, '');
  const rawBytes = Uint8Array.from(atob(cleanB64), (ch) => ch.charCodeAt(0));
  const pkcs8 = isPkcs1 ? pkcs1ToPkcs8(rawBytes) : rawBytes;
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const header = b64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = b64Url(enc.encode(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId })));
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${header}.${payload}`)));
  const jwt = `${header}.${payload}.${b64Url(sig)}`;
  const instRes = await fetch('https://api.github.com/app/installations?per_page=100', {
    headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json', 'User-Agent': 'chatgpt-code-to-cloud' },
  });
  if (!instRes.ok) throw new Error(`Failed to list GitHub App installations (HTTP ${instRes.status}).`);
  const installs = (await instRes.json()) as Array<{ id: number; account?: { login?: string } }>;
  const match = installs.find((i) => i.account?.login?.toLowerCase() === accountLogin.toLowerCase());
  if (!match) throw new Error(`GitHub App is not installed on "${accountLogin}".`);
  const tokRes = await fetch(`https://api.github.com/app/installations/${match.id}/access_tokens`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json', 'User-Agent': 'chatgpt-code-to-cloud' },
  });
  if (!tokRes.ok) throw new Error(`Failed to mint installation token (HTTP ${tokRes.status}).`);
  const tokData = (await tokRes.json()) as { token?: string };
  if (!tokData.token) throw new Error('Installation token missing in GitHub response.');
  return tokData.token;
}

// 5. Authorized repositories (live GitHub App API)
app.get('/api/github/repos', async (c) => {
  const auth = await requireSession(c);
  if ('error' in auth) return auth.error;
  try {
    const token = await getInstallationToken(c.env, auth.session.login);
    const ghRes = await fetch('https://api.github.com/installation/repositories?per_page=100', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'chatgpt-code-to-cloud' },
    });
    if (!ghRes.ok) {
      return c.json({ error: 'GITHUB_API_ERROR', message: `GitHub returned HTTP ${ghRes.status}.` }, 502);
    }
    const data = (await ghRes.json()) as {
      repositories: Array<{ id: number; name: string; full_name: string; default_branch: string; private: boolean; owner: { login: string }; permissions?: { pull: boolean; push: boolean } }>;
    };
    return c.json({
      repositories: (data.repositories ?? []).map((r) => ({
        id: r.id,
        owner: r.owner.login,
        name: r.name,
        fullName: r.full_name,
        defaultBranch: r.default_branch,
        private: r.private,
        permissions: r.permissions,
      })),
    });
  } catch (err) {
    return c.json({ error: 'GITHUB_TOKEN_ERROR', message: err instanceof Error ? err.message : 'GitHub error.' }, 502);
  }
});

// 6. Branch listing (live GitHub App API)
app.get('/api/github/repos/:owner/:repo/branches', async (c) => {
  const auth = await requireSession(c);
  if ('error' in auth) return auth.error;
  const owner = encodeURIComponent(c.req.param('owner'));
  const repo = encodeURIComponent(c.req.param('repo'));
  try {
    const token = await getInstallationToken(c.env, auth.session.login);
    const ghHeaders = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'chatgpt-code-to-cloud' };
    const [repoRes, brRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers: ghHeaders }),
      fetch(`https://api.github.com/repos/${owner}/${repo}/branches?per_page=100`, { headers: ghHeaders }),
    ]);
    if (!brRes.ok) {
      return c.json({ error: 'GITHUB_API_ERROR', message: `GitHub returned HTTP ${brRes.status}.` }, 502);
    }
    const repoData = repoRes.ok ? ((await repoRes.json()) as { default_branch?: string }) : {};
    const defaultBranch = repoData.default_branch ?? 'main';
    const rawBranches = (await brRes.json()) as Array<{ name: string; commit: { sha: string }; protected: boolean }>;
    return c.json({
      branches: rawBranches.map((b) => ({
        name: b.name,
        sha: b.commit.sha,
        isDefault: b.name === defaultBranch,
        protected: Boolean(b.protected),
      })),
    });
  } catch (err) {
    return c.json({ error: 'GITHUB_TOKEN_ERROR', message: err instanceof Error ? err.message : 'GitHub error.' }, 502);
  }
});

// 6b. Push approved changes directly to GitHub (live GitHub Contents API)
app.post('/api/github/commit', async (c) => {
  const auth = await requireSession(c);
  if ('error' in auth) return auth.error;
  const body = (await c.req.json().catch(() => null)) as {
    repository?: string; branch?: string; bundleId?: string; projectName?: string;
    explicitUserConfirmed?: boolean; commitMessage?: string;
    files?: Array<{ path: string; operation: string; preparedContent?: string }>;
  } | null;
  if (!body?.repository || !body.branch || !body.bundleId || !body.explicitUserConfirmed || !Array.isArray(body.files)) {
    return c.json({ ok: false, errorCode: 'INVALID_REQUEST', errorMessage: 'Missing required commit fields or confirmation.' }, 400);
  }
  const [owner, repo] = body.repository.split('/');
  if (!owner || !repo) {
    return c.json({ ok: false, errorCode: 'INVALID_REPO', errorMessage: 'Repository must be owner/repo.' }, 400);
  }
  const commitMessage = body.commitMessage?.trim() || `CBP Bridge: ${body.projectName ?? body.bundleId}`;
  try {
    const token = await getInstallationToken(c.env, auth.session.login);
    const ghHeaders = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'chatgpt-code-to-cloud' };
    const fileResults: Array<{ path: string; operation: string; status: string; sha?: string; commitUrl?: string; message: string }> = [];
    let lastCommitSha: string | undefined;
    let lastCommitUrl: string | undefined;
    for (const file of body.files) {
      const encodedPath = file.path.split('/').map(encodeURIComponent).join('/');
      const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;
      const getRes = await fetch(`${url}?ref=${encodeURIComponent(body.branch)}`, { headers: ghHeaders });
      const existing = getRes.ok ? ((await getRes.json()) as { sha?: string }) : null;
      if (file.operation === 'DELETE') {
        if (!existing?.sha) {
          fileResults.push({ path: file.path, operation: file.operation, status: 'SKIPPED', message: 'File not found on branch.' });
          continue;
        }
        const delRes = await fetch(url, { method: 'DELETE', headers: ghHeaders, body: JSON.stringify({ message: commitMessage, sha: existing.sha, branch: body.branch }) });
        const delData = (await delRes.json().catch(() => ({}))) as { commit?: { sha?: string; html_url?: string }; message?: string };
        if (!delRes.ok) {
          fileResults.push({ path: file.path, operation: file.operation, status: 'FAILED', message: delData.message ?? `HTTP ${delRes.status}` });
          continue;
        }
        lastCommitSha = delData.commit?.sha; lastCommitUrl = delData.commit?.html_url;
        fileResults.push({ path: file.path, operation: file.operation, status: 'SUCCESS', commitUrl: lastCommitUrl, message: 'Deleted from GitHub.' });
      } else {
        if (typeof file.preparedContent !== 'string') {
          fileResults.push({ path: file.path, operation: file.operation, status: 'FAILED', message: 'Missing prepared content.' });
          continue;
        }
        const payload: Record<string, string> = { message: commitMessage, content: utf8ToBase64(file.preparedContent), branch: body.branch };
        if (existing?.sha) payload.sha = existing.sha;
        const putRes = await fetch(url, { method: 'PUT', headers: ghHeaders, body: JSON.stringify(payload) });
        const putData = (await putRes.json().catch(() => ({}))) as { content?: { sha?: string }; commit?: { sha?: string; html_url?: string }; message?: string };
        if (!putRes.ok) {
          fileResults.push({ path: file.path, operation: file.operation, status: 'FAILED', message: putData.message ?? `HTTP ${putRes.status}` });
          continue;
        }
        lastCommitSha = putData.commit?.sha; lastCommitUrl = putData.commit?.html_url;
        fileResults.push({ path: file.path, operation: file.operation, status: 'SUCCESS', sha: putData.content?.sha, commitUrl: lastCommitUrl, message: existing?.sha ? 'Updated on GitHub.' : 'Created on GitHub.' });
      }
    }
    const ok = fileResults.every((r) => r.status === 'SUCCESS' || r.status === 'SKIPPED');
    return c.json({ ok, repository: body.repository, branch: body.branch, bundleId: body.bundleId, commitSha: lastCommitSha, commitUrl: lastCommitUrl, commitMessage, fileResults });
  } catch (err) {
    return c.json({ ok: false, repository: body.repository, branch: body.branch, bundleId: body.bundleId, commitMessage, fileResults: [], errorCode: 'COMMIT_FAILED', errorMessage: err instanceof Error ? err.message : 'GitHub commit failed.' }, 502);
  }
});

  // 7. CBP package validation (reuses Phase 2 parser & validator!)
  app.post('/api/cbp/validate', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsedBody = cbpValidateRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        {
          ok: false,
          error: 'INVALID_REQUEST',
          message: parsedBody.error.issues[0]?.message ?? 'Invalid request body.',
        },
        400
      );
    }

    const result = parseAndValidateCbpPackage(parsedBody.data.rawPackage);
    if (!result.ok) {
      return c.json({ ok: false, errors: result.errors }, 422);
    }

    return c.json({
      ok: true,
      metadata: {
        protocol: result.package.protocol,
        protocolVersion: result.package.protocolVersion,
        bundleId: result.package.bundleId,
        projectId: result.package.projectId,
        projectName: result.package.projectName,
        repository: result.package.repository,
        branch: result.package.branch,
        publish: result.package.publish,
        fileCount: result.package.files.length,
        files: result.package.files.map((f) => ({
          path: f.path,
          operation: f.operation,
          contentBytes: f.contentBytes,
        })),
      },
    });
  });

  // 8. Change-plan metadata & bundle idempotency (auth + CSRF required; no source code stored)
  app.post('/api/plans/metadata', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    if (!verifyCsrf(auth.session, c.req.header(CSRF_HEADER_NAME))) {
      return c.json({ error: 'CSRF_INVALID', message: 'Invalid CSRF token.' }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = changePlanMetadataSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: 'INVALID_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid plan metadata.',
        },
        400
      );
    }

    const existing = await getBundleStatus(
      c.env.DB!,
      auth.session.userId,
      parsed.data.bundleId
    );
    if (existing) {
      return c.json(
        {
          error: 'DUPLICATE_BUNDLE',
          message: `Bundle "${parsed.data.bundleId}" has already been recorded.`,
          existing,
        },
        409
      );
    }

    const id = `bnd-${generateOpaqueToken(8)}`;
    await insertProcessedBundleMetadata(c.env.DB!, {
      id,
      userId: auth.session.userId,
      ...parsed.data,
    });

    return c.json({ ok: true, id, bundleId: parsed.data.bundleId }, 201);
  });

  // 9. Push operation status (auth required)
  app.get('/api/push/status/:bundleId', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    const status = await getBundleStatus(
      c.env.DB!,
      auth.session.userId,
      c.req.param('bundleId')
    );
    if (!status) {
      return c.json({ error: 'NOT_FOUND', message: 'Bundle not found.' }, 404);
    }
    return c.json({ ok: true, status });
  });

  // 10. Activity history (auth required; metadata only)
  app.get('/api/activity', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    const activity = await listUserActivity(c.env.DB!, auth.session.userId);
    return c.json({ activity });
  });

  // 11. User settings (auth required; CSRF required for PUT)
  app.get('/api/settings', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    const settings = await getUserSettings(c.env.DB!, auth.session.userId);
    return c.json({ settings });
  });

  app.put('/api/settings', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    if (!verifyCsrf(auth.session, c.req.header(CSRF_HEADER_NAME))) {
      return c.json({ error: 'CSRF_INVALID', message: 'Invalid CSRF token.' }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = userSettingsUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: 'INVALID_REQUEST',
          message: parsed.error.issues[0]?.message ?? 'Invalid settings payload.',
        },
        400
      );
    }

    const updated = await upsertUserSettings(
      c.env.DB!,
      auth.session.userId,
      parsed.data
    );
    return c.json({ ok: true, settings: updated });
  });
// 12. Start GitHub App OAuth login
  app.get('/api/auth/login', async (c) => {
    const clientId = c.env?.GITHUB_CLIENT_ID;
    const callbackUrl = c.env?.GITHUB_CALLBACK_URL;
    if (!clientId || !callbackUrl) {
      return c.json(
        { error: 'CONFIG_MISSING', message: 'GitHub OAuth is not configured.' },
        503
      );
    }
    const state = generateOpaqueToken(16);
    c.header(
      'Set-Cookie',
      `cbp_oauth_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
    );
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', callbackUrl);
    url.searchParams.set('state', state);
    return c.redirect(url.toString(), 302);
  });

  // 13. Finish GitHub App OAuth login & save persistent 30-day session in D1
  app.get('/api/auth/callback', async (c) => {
    const code = c.req.query('code');
    const state = c.req.query('state');
    const cookieHeader = c.req.header('cookie') ?? '';
    const stateMatch = cookieHeader.match(/(?:^|;\s*)cbp_oauth_state=([^;]+)/);
    const expectedState = stateMatch?.[1];

    if (!code || !state || !expectedState || !constantTimeEqual(expectedState, state)) {
      return c.json({ error: 'OAUTH_STATE_INVALID', message: 'Invalid login state.' }, 400);
    }

   const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'chatgpt-code-to-cloud',
      },
      body: new URLSearchParams({
        client_id: c.env.GITHUB_CLIENT_ID ?? '',
        client_secret: (c.env.GITHUB_CLIENT_SECRET ?? '').trim(),
        code,
        redirect_uri: c.env.GITHUB_CALLBACK_URL ?? '',
      }).toString(),
    });
    const rawText = await tokenRes.text();
    let tokenData: {
      access_token?: string;
      error?: string;
      error_description?: string;
    } | null = null;
    try {
      tokenData = JSON.parse(rawText);
    } catch {
      tokenData = null;
    }
    if (!tokenData?.access_token) {
      return c.json(
        {
          error: 'OAUTH_EXCHANGE_FAILED',
          status: tokenRes.status,
          githubError: tokenData?.error ?? 'non_json_response',
          message:
            tokenData?.error_description ??
            'GitHub rejected the token exchange.',
        },
        401
      );
    }

    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'chatgpt-code-to-cloud',
      },
    });
    if (!userRes.ok) {
      return c.json({ error: 'GITHUB_USER_FAILED', message: 'Could not read GitHub profile.' }, 502);
    }
    const ghUser = (await userRes.json()) as { id: number; login: string; name?: string | null };

    const db = c.env.DB!;
    const userId = `usr-${ghUser.id}`;
    await db
      .prepare(
        `INSERT INTO users (id, github_user_id, login, display_name, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(github_user_id) DO UPDATE SET
           login = excluded.login,
           display_name = excluded.display_name,
           updated_at = datetime('now')`
      )
      .bind(userId, String(ghUser.id), ghUser.login, ghUser.name ?? ghUser.login)
      .run();

    const sessionToken = generateOpaqueToken(32);
    const tokenHash = await hashSessionToken(sessionToken);
    const csrfToken = generateOpaqueToken(16);
    const sessionId = `ses-${generateOpaqueToken(12)}`;
    const maxAgeSeconds = 60 * 60 * 24 * 30; // 30 days
    const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000).toISOString();

    await db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(sessionId, userId, tokenHash, csrfToken, expiresAt)
      .run();

    const appOrigin = (c.env.ALLOWED_ORIGIN ?? 'https://gpt-to-github.pages.dev')
      .split(',')[0]
      .trim();

    c.header(
      'Set-Cookie',
      `cbp_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${maxAgeSeconds}`
    );
    return c.redirect(`${appOrigin}/?connected=1`, 302);
  });
  return app;
}

const app = createWorkerApp();
export default app;
