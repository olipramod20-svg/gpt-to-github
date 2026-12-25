/**
 * Server-side GitHub App configuration & security helpers.
 * NEVER import this file into frontend React components or browser bundles.
 */

export interface GitHubServerConfig {
  appId: string;
  privateKey: string;
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  sessionSecret: string;
  allowedOrigin: string;
  allowedRepositories: string[];
}

export interface GitHubConfigCheckResult {
  configured: boolean;
  state: 'configuration_required' | 'ready';
  missingEnvVars: string[];
  config?: GitHubServerConfig;
}

const REQUIRED_ENV_VARS = [
  'GITHUB_APP_ID',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_CLIENT_ID',
  'GITHUB_CLIENT_SECRET',
  'GITHUB_CALLBACK_URL',
  'SESSION_SECRET',
  'ALLOWED_ORIGIN',
] as const;

export function loadGitHubServerConfig(
  env: Record<string, string | undefined>
): GitHubConfigCheckResult {
  const missingEnvVars: string[] = [];

  for (const key of REQUIRED_ENV_VARS) {
    const val = env[key];
    if (!val || val.trim().length === 0) {
      missingEnvVars.push(key);
    }
  }

  if (missingEnvVars.length > 0) {
    return {
      configured: false,
      state: 'configuration_required',
      missingEnvVars,
    };
  }

  const allowedRepositories = (env.GITHUB_ALLOWED_REPOS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    configured: true,
    state: 'ready',
    missingEnvVars: [],
    config: {
      appId: env.GITHUB_APP_ID!.trim(),
      privateKey: env.GITHUB_APP_PRIVATE_KEY!,
      clientId: env.GITHUB_CLIENT_ID!.trim(),
      clientSecret: env.GITHUB_CLIENT_SECRET!.trim(),
      callbackUrl: env.GITHUB_CALLBACK_URL!.trim(),
      sessionSecret: env.SESSION_SECRET!.trim(),
      allowedOrigin: env.ALLOWED_ORIGIN!.trim(),
      allowedRepositories,
    },
  };
}

export function isAllowedOrigin(
  requestOrigin: string | undefined,
  configuredOrigin: string
): boolean {
  if (!requestOrigin) return false;
  return requestOrigin.replace(/\/+$/, '') === configuredOrigin.replace(/\/+$/, '');
}

export function createCsrfStateToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function verifyCsrfStateToken(
  expected: string | undefined,
  received: string | undefined
): boolean {
  if (!expected || !received || expected.length !== received.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    mismatch |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return mismatch === 0;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
}

export function createInMemoryRateLimiter(
  maxRequests: number,
  windowMs: number
) {
  const buckets = new Map<string, number[]>();

  return function checkRateLimit(clientKey: string, nowMs = Date.now()): RateLimitDecision {
    const windowStart = nowMs - windowMs;
    const recent = (buckets.get(clientKey) ?? []).filter((ts) => ts > windowStart);

    if (recent.length >= maxRequests) {
      buckets.set(clientKey, recent);
      return { allowed: false, remaining: 0 };
    }

    recent.push(nowMs);
    buckets.set(clientKey, recent);
    return { allowed: true, remaining: Math.max(0, maxRequests - recent.length) };
  };
}

export interface SafeAuditEvent {
  timestamp: string;
  action: 'github_connect' | 'github_disconnect' | 'github_commit';
  repository?: string;
  branch?: string;
  bundleId?: string;
  projectId?: string;
  fileCount?: number;
  outcome: 'success' | 'failed' | 'conflict';
}

/**
 * Formats an audit record strictly omitting credentials, tokens, private keys, and source contents.
 */
export function formatSafeAuditEvent(event: SafeAuditEvent): Record<string, string | number> {
  const record: Record<string, string | number> = {
    timestamp: event.timestamp,
    action: event.action,
    outcome: event.outcome,
  };
  if (event.repository) record.repository = event.repository;
  if (event.branch) record.branch = event.branch;
  if (event.bundleId) record.bundleId = event.bundleId;
  if (event.projectId) record.projectId = event.projectId;
  if (event.fileCount !== undefined) record.fileCount = event.fileCount;
  return record;
}
