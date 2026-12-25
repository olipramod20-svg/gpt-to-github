import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../src/lib/api/client';
import { createWorkerApp } from '../index';
import {
  buildSessionCookie,
  hashSessionToken,
  SESSION_COOKIE_NAME,
} from '../security';
import type { D1DatabaseLike, WorkerEnv } from '../types';

function createMockD1(options: {
  sessions?: Array<{
    id: string;
    user_id: string;
    token_hash: string;
    csrf_token: string;
    expires_at: string;
    revoked_at: string | null;
    login: string;
  }>;
  bundles?: Set<string>;
} = {}): D1DatabaseLike & { revokedIds: string[]; recordedBundles: string[] } {
  const sessions = options.sessions ?? [];
  const bundles = options.bundles ?? new Set<string>();
  const revokedIds: string[] = [];
  const recordedBundles: string[] = [];

  return {
    revokedIds,
    recordedBundles,
    prepare(query: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          params = values;
          return stmt;
        },
        async first<T>() {
          if (query.includes('SELECT 1')) {
            return { ok: 1 } as T;
          }
          if (query.includes('FROM sessions s')) {
            const hash = params[0] as string;
            const found = sessions.find((s) => s.token_hash === hash) ?? null;
            return found as T | null;
          }
          if (query.includes('FROM processed_bundles')) {
            const key = `${String(params[0])}:${String(params[1])}`;
            if (!bundles.has(key)) return null;
            return {
              bundle_id: params[1],
              project_id: 'proj-1',
              repository: 'octocat/repo',
              branch: 'bridge-sync',
              status: 'PREPARED',
              commit_url: null,
              updated_at: '2026-12-25T00:00:00.000Z',
            } as T;
          }
          if (query.includes('FROM user_settings')) {
            return null;
          }
          return null;
        },
        async all<T>() {
          if (query.includes('FROM activity_records')) {
            return {
              results: [
                {
                  id: 'act-1',
                  bundle_id: 'bundle-001',
                  project_name: 'Demo',
                  repository: 'octocat/repo',
                  branch: 'bridge-sync',
                  file_count: 1,
                  publish_requested: 0,
                  status: 'PREPARED',
                  commit_url: null,
                  summary: 'Metadata only.',
                  created_at: '2026-12-25T00:00:00.000Z',
                },
              ] as T[],
            };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (query.includes('UPDATE sessions SET revoked_at')) {
            const sid = params[1] as string;
            revokedIds.push(sid);
            const target = sessions.find((s) => s.id === sid);
            if (target) target.revoked_at = params[0] as string;
          }
          if (query.includes('INSERT INTO processed_bundles')) {
            const key = `${String(params[1])}:${String(params[2])}`;
            bundles.add(key);
            recordedBundles.push(key);
          }
          return { success: true };
        },
      };
      return stmt;
    },
  };
}

describe('Phase 6 Cloudflare Worker Backend & D1 Security', () => {
  it('1. returns healthy status with database connected and unconfigured GitHub state', async () => {
    const app = createWorkerApp();
    const db = createMockD1();
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'local',
      ALLOWED_ORIGIN: 'http://localhost:5173',
    };

    const res = await app.request('/api/health', {}, env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; database: string; githubConfigured: boolean };
    expect(data.ok).toBe(true);
    expect(data.database).toBe('connected');
    expect(data.githubConfigured).toBe(false);
  });

  it('2. validates CBP requests and rejects malformed JSON payloads', async () => {
    const app = createWorkerApp();
    const res = await app.request(
      '/api/cbp/validate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawPackage: '' }),
      },
      {}
    );
    expect(res.status).toBe(400);
  });

  it('3. reports configuration_required for auth status without SESSION_SECRET', async () => {
    const app = createWorkerApp();
    const res = await app.request('/api/auth/status', {}, { DB: createMockD1() });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { configured: boolean; state: string };
    expect(data.configured).toBe(false);
    expect(data.state).toBe('configuration_required');
  });

  it('4. detects expired sessions and blocks unauthorized API access', async () => {
    const rawToken = 'expired-token-value';
    const tokenHash = await hashSessionToken(rawToken);
    const db = createMockD1({
      sessions: [
        {
          id: 'sess-exp',
          user_id: 'u1',
          token_hash: tokenHash,
          csrf_token: 'csrf-123',
          expires_at: '2020-01-01T00:00:00.000Z',
          revoked_at: null,
          login: 'octocat',
        },
      ],
    });
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: db, SESSION_SECRET: 'test-secret' };

    const statusRes = await app.request(
      '/api/auth/status',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${rawToken}` } },
      env
    );
    const statusData = (await statusRes.json()) as { authenticated: boolean; state: string };
    expect(statusData.authenticated).toBe(false);
    expect(statusData.state).toBe('session_expired');

    const unauthRepos = await app.request('/api/github/repos', {}, env);
    expect(unauthRepos.status).toBe(401);
  });

  it('5. enforces CSRF verification and revokes session on logout', async () => {
    const rawToken = 'active-token-value';
    const tokenHash = await hashSessionToken(rawToken);
    const db = createMockD1({
      sessions: [
        {
          id: 'sess-active',
          user_id: 'u1',
          token_hash: tokenHash,
          csrf_token: 'valid-csrf-token',
          expires_at: '2099-01-01T00:00:00.000Z',
          revoked_at: null,
          login: 'octocat',
        },
      ],
    });
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: db, SESSION_SECRET: 'test-secret', ENVIRONMENT: 'production' };

    const badCsrf = await app.request(
      '/api/auth/logout',
      {
        method: 'POST',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
          'X-CSRF-Token': 'wrong-token',
        },
      },
      env
    );
    expect(badCsrf.status).toBe(403);

    const okLogout = await app.request(
      '/api/auth/logout',
      {
        method: 'POST',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
          'X-CSRF-Token': 'valid-csrf-token',
        },
      },
      env
    );
    expect(okLogout.status).toBe(200);
    expect(db.revokedIds).toContain('sess-active');
    expect(buildSessionCookie('tok', 3600, true)).toContain('Secure');
    expect(buildSessionCookie('tok', 3600, true)).toContain('HttpOnly');
  });

  it('6. rejects disallowed CORS origins and enforces rate limiting', async () => {
    const app = createWorkerApp({ rateLimitMax: 2, rateLimitWindowMs: 60_000 });
    const env: WorkerEnv = { ALLOWED_ORIGIN: 'http://localhost:5173' };

    const badOrigin = await app.request(
      '/api/health',
      { headers: { Origin: 'https://evil.example' } },
      env
    );
    expect(badOrigin.status).toBe(403);

    expect((await app.request('/api/health', {}, env)).status).toBe(200);
    expect((await app.request('/api/health', {}, env)).status).toBe(200);
    expect((await app.request('/api/health', {}, env)).status).toBe(429);
  });

  it('7. enforces bundle idempotency and returns metadata-only activity', async () => {
    const rawToken = 'bundle-token';
    const tokenHash = await hashSessionToken(rawToken);
    const db = createMockD1({
      sessions: [
        {
          id: 'sess-b',
          user_id: 'u1',
          token_hash: tokenHash,
          csrf_token: 'csrf-b',
          expires_at: '2099-01-01T00:00:00.000Z',
          revoked_at: null,
          login: 'octocat',
        },
      ],
    });
    const app = createWorkerApp();
    const env: WorkerEnv = { DB: db, SESSION_SECRET: 'secret' };
    const headers = {
      Cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
      'X-CSRF-Token': 'csrf-b',
      'Content-Type': 'application/json',
    };
    const payload = JSON.stringify({
      bundleId: 'bundle-uniq-1',
      projectId: 'proj-1',
      projectName: 'Demo',
      repository: 'octocat/demo',
      branch: 'bridge-sync',
      fileCount: 2,
      publishRequested: false,
      status: 'PREPARED',
    });

    const first = await app.request('/api/plans/metadata', { method: 'POST', headers, body: payload }, env);
    expect(first.status).toBe(201);

    const dup = await app.request('/api/plans/metadata', { method: 'POST', headers, body: payload }, env);
    expect(dup.status).toBe(409);

    const actRes = await app.request('/api/activity', { headers }, env);
    expect(actRes.status).toBe(200);
    const actData = (await actRes.json()) as { activity: Array<Record<string, unknown>> };
    expect(actData.activity[0]).not.toHaveProperty('content');
    expect(actData.activity[0]).not.toHaveProperty('source_code');
  });

  it('8. reports honest GitHub configuration_required status without credentials', async () => {
    const app = createWorkerApp();
    const res = await app.request('/api/github/status', {}, {});
    expect(res.status).toBe(200);
    const data = (await res.json()) as { configured: boolean; connected: boolean; state: string };
    expect(data.configured).toBe(false);
    expect(data.connected).toBe(false);
    expect(data.state).toBe('configuration_required');
  });

  it('9. verifies D1 migration SQL defines all required tables and excludes secret columns', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'worker/migrations/0001_initial.sql'),
      'utf-8'
    );
    const requiredTables = [
      'schema_migrations',
      'users',
      'sessions',
      'github_installations',
      'authorized_repositories',
      'processed_bundles',
      'operation_metadata',
      'activity_records',
      'deployment_metadata',
      'user_settings',
    ];
    for (const table of requiredTables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    expect(sql).toContain('FOREIGN KEY');
    expect(sql).toContain('UNIQUE (user_id, bundle_id)');
    expect(sql.toLowerCase()).not.toContain('private_key');
    expect(sql.toLowerCase()).not.toContain('access_token');
  });

  it('10. handles network failures and explicit mock mode in frontend API client', async () => {
    const mockClient = createApiClient({ mockMode: true });
    const mockRes = await mockClient.getHealth();
    expect(mockRes.ok).toBe(false);
    expect(mockRes.mode).toBe('mock');
    expect(mockRes.errorCode).toBe('MOCK_MODE_ACTIVE');

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const liveClient = createApiClient({ baseUrl: '/api' });
    const netRes = await liveClient.getHealth();
    expect(netRes.ok).toBe(false);
    expect(netRes.errorCode).toBe('NETWORK_ERROR');
    vi.unstubAllGlobals();
  });
});
