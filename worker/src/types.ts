export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface WorkerEnv {
  DB?: D1DatabaseLike;
  ENVIRONMENT?: string;
  ALLOWED_ORIGIN?: string;
  DEFAULT_SYNC_BRANCH?: string;
  SESSION_SECRET?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_CALLBACK_URL?: string;
  GITHUB_ALLOWED_REPOS?: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  expiresAt: string;
  revokedAt: string | null;
  login: string;
}

export interface UserSettingsRecord {
  userId: string;
  defaultBranch: string;
  requireExplicitConfirm: boolean;
  updatedAt: string;
}

export interface ActivityDbRecord {
  id: string;
  bundleId: string;
  projectName: string;
  repository: string;
  branch: string;
  fileCount: number;
  publishRequested: boolean;
  status: string;
  commitUrl?: string;
  summary: string;
  timestamp: string;
}
