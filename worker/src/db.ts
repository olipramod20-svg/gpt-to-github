import type {
  ActivityDbRecord,
  D1DatabaseLike,
  SessionRecord,
  UserSettingsRecord,
} from './types';

export async function pingDatabase(db: D1DatabaseLike | undefined): Promise<boolean> {
  if (!db) return false;
  try {
    await db.prepare('SELECT 1 AS ok').first();
    return true;
  } catch {
    return false;
  }
}

export async function findActiveSession(
  db: D1DatabaseLike,
  tokenHash: string,
  nowIso = new Date().toISOString()
): Promise<SessionRecord | null> {
  const row = await db
    .prepare(
      `SELECT s.id, s.user_id, s.token_hash, s.csrf_token, s.expires_at, s.revoked_at, u.login
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?1`
    )
    .bind(tokenHash)
    .first<{
      id: string;
      user_id: string;
      token_hash: string;
      csrf_token: string;
      expires_at: string;
      revoked_at: string | null;
      login: string;
    }>();

  if (!row) return null;
  if (row.revoked_at !== null) return null;
  if (Date.parse(row.expires_at) <= Date.parse(nowIso)) return null;

  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    csrfToken: row.csrf_token,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    login: row.login,
  };
}

export async function revokeSessionById(
  db: D1DatabaseLike,
  sessionId: string,
  nowIso = new Date().toISOString()
): Promise<void> {
  await db
    .prepare('UPDATE sessions SET revoked_at = ?1 WHERE id = ?2')
    .bind(nowIso, sessionId)
    .run();
}

export async function getBundleStatus(
  db: D1DatabaseLike,
  userId: string,
  bundleId: string
): Promise<{
  bundleId: string;
  projectId: string;
  repository: string;
  branch: string;
  status: string;
  commitUrl?: string;
  updatedAt: string;
} | null> {
  const row = await db
    .prepare(
      `SELECT bundle_id, project_id, repository, branch, status, commit_url, updated_at
       FROM processed_bundles
       WHERE user_id = ?1 AND bundle_id = ?2`
    )
    .bind(userId, bundleId)
    .first<{
      bundle_id: string;
      project_id: string;
      repository: string;
      branch: string;
      status: string;
      commit_url: string | null;
      updated_at: string;
    }>();

  if (!row) return null;
  return {
    bundleId: row.bundle_id,
    projectId: row.project_id,
    repository: row.repository,
    branch: row.branch,
    status: row.status,
    commitUrl: row.commit_url ?? undefined,
    updatedAt: row.updated_at,
  };
}

export async function insertProcessedBundleMetadata(
  db: D1DatabaseLike,
  params: {
    id: string;
    userId: string;
    bundleId: string;
    projectId: string;
    projectName: string;
    repository: string;
    branch: string;
    fileCount: number;
    publishRequested: boolean;
    status: string;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO processed_bundles
       (id, user_id, bundle_id, project_id, project_name, repository, branch, file_count, publish_requested, status)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
    )
    .bind(
      params.id,
      params.userId,
      params.bundleId,
      params.projectId,
      params.projectName,
      params.repository,
      params.branch,
      params.fileCount,
      params.publishRequested ? 1 : 0,
      params.status
    )
    .run();
}

export async function listUserActivity(
  db: D1DatabaseLike,
  userId: string,
  limit = 25
): Promise<ActivityDbRecord[]> {
  const result = await db
    .prepare(
      `SELECT id, bundle_id, project_name, repository, branch, file_count, publish_requested, status, commit_url, summary, created_at
       FROM activity_records
       WHERE user_id = ?1
       ORDER BY created_at DESC
       LIMIT ?2`
    )
    .bind(userId, Math.min(Math.max(1, limit), 100))
    .all<{
      id: string;
      bundle_id: string;
      project_name: string;
      repository: string;
      branch: string;
      file_count: number;
      publish_requested: number;
      status: string;
      commit_url: string | null;
      summary: string;
      created_at: string;
    }>();

  return (result.results ?? []).map((row) => ({
    id: row.id,
    bundleId: row.bundle_id,
    projectName: row.project_name,
    repository: row.repository,
    branch: row.branch,
    fileCount: row.file_count,
    publishRequested: row.publish_requested === 1,
    status: row.status,
    commitUrl: row.commit_url ?? undefined,
    summary: row.summary,
    timestamp: row.created_at,
  }));
}

export async function listAuthorizedRepositoriesForUser(
  db: D1DatabaseLike,
  userId: string
): Promise<
  Array<{
    id: number;
    owner: string;
    name: string;
    fullName: string;
    defaultBranch: string;
    private: boolean;
    permissions: { pull: boolean; push: boolean };
  }>
> {
  const result = await db
    .prepare(
      `SELECT ar.github_repo_id, ar.owner, ar.name, ar.full_name, ar.default_branch, ar.can_push
       FROM authorized_repositories ar
       JOIN github_installations gi ON gi.id = ar.installation_ref_id
       WHERE gi.user_id = ?1 AND gi.status = 'active'`
    )
    .bind(userId)
    .all<{
      github_repo_id: number;
      owner: string;
      name: string;
      full_name: string;
      default_branch: string;
      can_push: number;
    }>();

  return (result.results ?? []).map((row) => ({
    id: row.github_repo_id,
    owner: row.owner,
    name: row.name,
    fullName: row.full_name,
    defaultBranch: row.default_branch,
    private: true,
    permissions: { pull: true, push: row.can_push === 1 },
  }));
}

export async function getUserSettings(
  db: D1DatabaseLike,
  userId: string
): Promise<UserSettingsRecord> {
  const row = await db
    .prepare(
      `SELECT user_id, default_branch, require_explicit_confirm, updated_at
       FROM user_settings
       WHERE user_id = ?1`
    )
    .bind(userId)
    .first<{
      user_id: string;
      default_branch: string;
      require_explicit_confirm: number;
      updated_at: string;
    }>();

  if (!row) {
    return {
      userId,
      defaultBranch: 'bridge-sync',
      requireExplicitConfirm: true,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    userId: row.user_id,
    defaultBranch: row.default_branch,
    requireExplicitConfirm: row.require_explicit_confirm === 1,
    updatedAt: row.updated_at,
  };
}

export async function upsertUserSettings(
  db: D1DatabaseLike,
  userId: string,
  settings: { defaultBranch: string; requireExplicitConfirm: boolean }
): Promise<UserSettingsRecord> {
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_settings (user_id, default_branch, require_explicit_confirm, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(user_id) DO UPDATE SET
         default_branch = excluded.default_branch,
         require_explicit_confirm = excluded.require_explicit_confirm,
         updated_at = excluded.updated_at`
    )
    .bind(
      userId,
      settings.defaultBranch,
      settings.requireExplicitConfirm ? 1 : 0,
      nowIso
    )
    .run();

  return {
    userId,
    defaultBranch: settings.defaultBranch,
    requireExplicitConfirm: settings.requireExplicitConfirm,
    updatedAt: nowIso,
  };
}
