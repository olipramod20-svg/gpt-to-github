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

  // 5. Authorized repositories (auth required)
  app.get('/api/github/repos', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    const repositories = await listAuthorizedRepositoriesForUser(
      c.env.DB!,
      auth.session.userId
    );
    return c.json({ repositories });
  });

  // 6. Branch listing placeholder (auth required; live GitHub API call in backend deployment)
  app.get('/api/github/repos/:owner/:repo/branches', async (c) => {
    const auth = await requireSession(c);
    if ('error' in auth) return auth.error;

    return c.json(
      {
        error: 'GITHUB_API_NOT_BOUND',
        message:
          'Live GitHub branch fetching requires deploying this Worker with a GitHub App installation token exchanger.',
      },
      501
    );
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
