import { describe, expect, it, vi } from 'vitest';
import {
  approveChangePlan,
  createInMemoryWorkspace,
  prepareChangePlan,
} from '../../fileManager';
import type { CbpPackage } from '../../cbp';
import {
  applyApprovedChangePlanToGitHub,
  createHttpGitHubService,
  createInMemoryBundleIdStore,
  DEFAULT_SYNC_BRANCH,
  isRepositoryAuthorized,
} from '../index';
import type {
  GitHubApiAdapter,
  GitHubBranch,
  GitHubRemoteFile,
  GitHubRepository,
} from '../types';
import {
  formatSafeAuditEvent,
  loadGitHubServerConfig,
  verifyCsrfStateToken,
  isAllowedOrigin,
} from '../../../../server/githubConfig';

const AUTH_REPOS: GitHubRepository[] = [
  {
    id: 1,
    owner: 'octocat',
    name: 'demo-repo',
    fullName: 'octocat/demo-repo',
    defaultBranch: 'main',
    private: true,
    permissions: { pull: true, push: true },
  },
  {
    id: 2,
    owner: 'octocat',
    name: 'readonly-repo',
    fullName: 'octocat/readonly-repo',
    defaultBranch: 'main',
    private: false,
    permissions: { pull: true, push: false },
  },
];

function createMockAdapter(
  initialFiles: Record<string, GitHubRemoteFile> = {}
): GitHubApiAdapter & { store: Map<string, GitHubRemoteFile> } {
  const store = new Map<string, GitHubRemoteFile>(Object.entries(initialFiles));
  const branches: GitHubBranch[] = [
    { name: 'main', sha: 'sha-main', isDefault: true, protected: true },
    { name: DEFAULT_SYNC_BRANCH, sha: 'sha-sync', isDefault: false, protected: false },
  ];

  return {
    store,
    async getAuthorizedRepositories() {
      return AUTH_REPOS;
    },
    async getBranches() {
      return branches;
    },
    async getFile(_owner, _repo, path) {
      return store.get(path) ?? null;
    },
    async putFile({ path, content }) {
      const nextSha = `sha-${content.length}`;
      store.set(path, { path, sha: nextSha, content });
      return {
        sha: nextSha,
        commitSha: `commit-${nextSha}`,
        commitUrl: `https://github.com/octocat/demo-repo/commit/commit-${nextSha}`,
      };
    },
    async deleteFile({ path }) {
      store.delete(path);
      return {
        commitSha: 'commit-delete',
        commitUrl: 'https://github.com/octocat/demo-repo/commit/commit-delete',
      };
    },
  };
}

function makePkg(files: CbpPackage['files'], overrides: Partial<CbpPackage> = {}): CbpPackage {
  return {
    protocol: 'CBP',
    protocolVersion: '1.0',
    bundleId: 'bundle-gh-001',
    projectId: 'demo-project',
    projectName: 'Demo Project',
    repository: 'octocat/demo-repo',
    branch: DEFAULT_SYNC_BRANCH,
    publish: false,
    files,
    totalBytes: 120,
    ...overrides,
  };
}

describe('Phase 4 GitHub Integration & Automated Commits', () => {
  it('1. reports configuration_required when credentials are missing', () => {
    const result = loadGitHubServerConfig({});
    expect(result.configured).toBe(false);
    expect(result.state).toBe('configuration_required');
    expect(result.missingEnvVars).toContain('GITHUB_APP_ID');
    expect(result.missingEnvVars).toContain('GITHUB_APP_PRIVATE_KEY');
  });

  it('2. loads valid server-side GitHub App configuration from env vars', () => {
    const result = loadGitHubServerConfig({
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY: 'placeholder-pem',
      GITHUB_CLIENT_ID: 'Iv1.test',
      GITHUB_CLIENT_SECRET: 'secret-value',
      GITHUB_CALLBACK_URL: 'http://localhost:5173/api/github/auth/callback',
      SESSION_SECRET: 'session-secret',
      ALLOWED_ORIGIN: 'http://localhost:5173',
      GITHUB_ALLOWED_REPOS: 'octocat/demo-repo',
    });
    expect(result.configured).toBe(true);
    expect(result.state).toBe('ready');
    expect(result.config?.allowedRepositories).toEqual(['octocat/demo-repo']);
  });

  it('3. lists authorized repositories and branches via adapter', async () => {
    const adapter = createMockAdapter();
    const repos = await adapter.getAuthorizedRepositories();
    const branches = await adapter.getBranches('octocat', 'demo-repo', 'main');
    expect(repos).toHaveLength(2);
    expect(branches.map((b) => b.name)).toContain(DEFAULT_SYNC_BRANCH);
  });

  it('4. validates repository authorization and write permissions', () => {
    expect(isRepositoryAuthorized('octocat/demo-repo', AUTH_REPOS)).toBe(true);
    expect(isRepositoryAuthorized('octocat/readonly-repo', AUTH_REPOS)).toBe(false);
    expect(isRepositoryAuthorized('other/unlisted', AUTH_REPOS)).toBe(false);
    expect(
      isRepositoryAuthorized('octocat/demo-repo', AUTH_REPOS, ['octocat/other'])
    ).toBe(false);
  });

  it('5. applies CREATE commit to GitHub with commit URL and project/bundle message', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePkg([
      { path: 'index.html', operation: 'CREATE', content: '<h1>Hi</h1>', contentBytes: 11 },
    ]);
    const plan = approveChangePlan(await prepareChangePlan(pkg, workspace));
    const adapter = createMockAdapter();

    const result = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });

    expect(result.ok).toBe(true);
    expect(result.commitUrl).toContain('github.com/octocat/demo-repo/commit/');
    expect(result.commitMessage).toContain('demo-project');
    expect(result.commitMessage).toContain('bundle-gh-001');
    expect(result.fileResults[0].status).toBe('SUCCESS');
    expect(adapter.store.get('index.html')?.content).toBe('<h1>Hi</h1>');
  });

  it('6. applies REPLACE, APPEND, PATCH, and DELETE commits cleanly', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'replace.txt': 'old',
      'append.txt': 'line1\n',
      'patch.ts': 'const mode = "dev";\n',
      'delete.txt': 'remove me',
    });

    const pkg = makePkg([
      { path: 'replace.txt', operation: 'REPLACE', content: 'new', contentBytes: 3 },
      { path: 'append.txt', operation: 'APPEND', content: 'line2\n', contentBytes: 6 },
      {
        path: 'patch.ts',
        operation: 'PATCH',
        patch: { match: 'const mode = "dev";', replace: 'const mode = "prod";' },
        contentBytes: 40,
      },
      { path: 'delete.txt', operation: 'DELETE', contentBytes: 0 },
    ]);

    const plan = approveChangePlan(await prepareChangePlan(pkg, workspace));
    const adapter = createMockAdapter({
      'replace.txt': { path: 'replace.txt', sha: 's1', content: 'old' },
      'append.txt': { path: 'append.txt', sha: 's2', content: 'line1\n' },
      'patch.ts': { path: 'patch.ts', sha: 's3', content: 'const mode = "dev";\n' },
      'delete.txt': { path: 'delete.txt', sha: 's4', content: 'remove me' },
    });

    const result = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });

    expect(result.ok).toBe(true);
    expect(result.fileResults.every((r) => r.status === 'SUCCESS')).toBe(true);
    expect(adapter.store.get('replace.txt')?.content).toBe('new');
    expect(adapter.store.get('append.txt')?.content).toBe('line1\nline2\n');
    expect(adapter.store.get('patch.ts')?.content).toBe('const mode = "prod";\n');
    expect(adapter.store.has('delete.txt')).toBe(false);
  });

  it('7. detects remote modification conflict when file changed after plan approval', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/app.ts': 'export const v = 1;',
    });
    const pkg = makePkg([
      { path: 'src/app.ts', operation: 'REPLACE', content: 'export const v = 2;', contentBytes: 19 },
    ]);
    const plan = approveChangePlan(await prepareChangePlan(pkg, workspace));
    const adapter = createMockAdapter({
      'src/app.ts': { path: 'src/app.ts', sha: 'remote-sha', content: 'export const v = 999;' },
    });

    const result = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });

    expect(result.ok).toBe(false);
    expect(result.fileResults[0].status).toBe('CONFLICT');
    expect(adapter.store.get('src/app.ts')?.content).toBe('export const v = 999;');
  });

  it('8. handles GitHub 409 SHA conflict gracefully', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/app.ts': 'export const v = 1;',
    });
    const pkg = makePkg([
      { path: 'src/app.ts', operation: 'REPLACE', content: 'export const v = 2;', contentBytes: 19 },
    ]);
    const plan = approveChangePlan(await prepareChangePlan(pkg, workspace));
    const adapter = createMockAdapter({
      'src/app.ts': { path: 'src/app.ts', sha: 's1', content: 'export const v = 1;' },
    });
    adapter.putFile = vi.fn().mockRejectedValue(new Error('HTTP 409 Conflict: sha mismatch'));

    const result = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });

    expect(result.ok).toBe(false);
    expect(result.fileResults[0].status).toBe('CONFLICT');
  });

  it('9. blocks duplicate commits for an already processed bundle ID', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePkg([
      { path: 'a.txt', operation: 'CREATE', content: 'hello', contentBytes: 5 },
    ]);
    const plan = approveChangePlan(await prepareChangePlan(pkg, workspace));
    const adapter = createMockAdapter();
    const bundleStore = createInMemoryBundleIdStore();

    const first = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
      bundleIdStore: bundleStore,
    });
    expect(first.ok).toBe(true);

    const second = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
      bundleIdStore: bundleStore,
    });
    expect(second.ok).toBe(false);
    expect(second.errorCode).toBe('DUPLICATE_BUNDLE');
  });

  it('10. blocks silent repository override and unauthorized repositories', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePkg([
      { path: 'a.txt', operation: 'CREATE', content: 'hello', contentBytes: 5 },
    ]);
    const plan = approveChangePlan(await prepareChangePlan(pkg, workspace));
    const adapter = createMockAdapter();

    const mismatch = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: 'octocat/other-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.errorCode).toBe('REPOSITORY_MISMATCH');

    const unauthPkg = makePkg(
      [{ path: 'a.txt', operation: 'CREATE', content: 'hello', contentBytes: 5 }],
      { repository: 'octocat/readonly-repo' }
    );
    const unauthPlan = approveChangePlan(await prepareChangePlan(unauthPkg, workspace));
    const unauth = await applyApprovedChangePlanToGitHub({
      plan: unauthPlan,
      selectedRepository: 'octocat/readonly-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });
    expect(unauth.ok).toBe(false);
    expect(unauth.errorCode).toBe('UNAUTHORIZED_REPOSITORY');
  });

  it('11. blocks unapproved plans and missing explicit user confirmation', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePkg([
      { path: 'a.txt', operation: 'CREATE', content: 'hello', contentBytes: 5 },
    ]);
    const prepared = await prepareChangePlan(pkg, workspace);
    const adapter = createMockAdapter();

    const unapproved = await applyApprovedChangePlanToGitHub({
      plan: prepared,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });
    expect(unapproved.ok).toBe(false);
    expect(unapproved.errorCode).toBe('PLAN_NOT_APPROVED');

    const approved = approveChangePlan(prepared);
    const unconfirmed = await applyApprovedChangePlanToGitHub({
      plan: approved,
      selectedRepository: 'octocat/demo-repo',
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: false,
      authorizedRepositories: AUTH_REPOS,
      adapter,
    });
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.errorCode).toBe('CONFIRMATION_REQUIRED');
  });

  it('12. verifies origin, CSRF tokens, and credential-free audit logs', () => {
    expect(isAllowedOrigin('http://localhost:5173', 'http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin('https://evil.example', 'http://localhost:5173')).toBe(false);
    expect(verifyCsrfStateToken('abc123', 'abc123')).toBe(true);
    expect(verifyCsrfStateToken('abc123', 'xyz789')).toBe(false);

    const audit = formatSafeAuditEvent({
      timestamp: '2026-12-25T00:00:00.000Z',
      action: 'github_commit',
      repository: 'octocat/demo-repo',
      branch: 'bridge-sync',
      bundleId: 'bundle-gh-001',
      projectId: 'demo-project',
      fileCount: 2,
      outcome: 'success',
    });
    expect(audit).not.toHaveProperty('token');
    expect(audit).not.toHaveProperty('content');
    expect(audit).not.toHaveProperty('privateKey');
  });

  it('13. handles disconnect and failed API requests safely in browser client', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' })
      .mockResolvedValueOnce({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    const service = createHttpGitHubService();
    const failedCommit = await service.pushApprovedChanges({
      repository: 'octocat/demo-repo',
      branch: DEFAULT_SYNC_BRANCH,
      bundleId: 'bundle-1',
      projectId: 'demo',
      projectName: 'Demo',
      explicitUserConfirmed: true,
      files: [],
    });
    expect(failedCommit.ok).toBe(false);
    expect(failedCommit.errorCode).toBe('API_ERROR');

    await expect(service.disconnect()).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });
});
