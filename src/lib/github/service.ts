import type {
  GitHubAuthStatus,
  GitHubBranch,
  GitHubCommitRequest,
  GitHubCommitResult,
  GitHubRepository,
} from './types';

export interface GitHubClientService {
  getAuthStatus(): Promise<GitHubAuthStatus>;
  getConnectUrl(): string;
  disconnect(): Promise<void>;
  listRepositories(): Promise<GitHubRepository[]>;
  listBranches(owner: string, repo: string): Promise<GitHubBranch[]>;
  pushApprovedChanges(request: GitHubCommitRequest): Promise<GitHubCommitResult>;
}

const WORKER_ORIGIN = 'https://chatgpt-code-to-cloud-api.olipramod20.workers.dev';
const API_BASE = `${WORKER_ORIGIN}/api/github`;

export function createHttpGitHubService(): GitHubClientService {
  return {
    async getAuthStatus(): Promise<GitHubAuthStatus> {
      try {
        const response = await fetch(`${API_BASE}/status`, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) {
          return {
            configured: false,
            connected: false,
            state: 'configuration_required',
            message:
              'GitHub backend endpoint is not configured on this server yet. See docs/GITHUB_SETUP.md.',
          };
        }
        return (await response.json()) as GitHubAuthStatus;
      } catch {
        return {
          configured: false,
          connected: false,
          state: 'configuration_required',
          message:
            'GitHub backend is unavailable in static preview mode. Configure server-side GitHub App credentials (see docs/GITHUB_SETUP.md).',
        };
      }
    },

    getConnectUrl(): string {
      return `${WORKER_ORIGIN}/api/auth/login`;
    },

    async disconnect(): Promise<void> {
      const response = await fetch(`${WORKER_ORIGIN}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        throw new Error('Failed to disconnect GitHub session.');
      }
    },

    async listRepositories(): Promise<GitHubRepository[]> {
      const response = await fetch(`${API_BASE}/repos`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error('Unable to load authorized repositories.');
      }
      const data = (await response.json()) as { repositories: GitHubRepository[] };
      return data.repositories;
    },

    async listBranches(owner: string, repo: string): Promise<GitHubBranch[]> {
      const safeOwner = encodeURIComponent(owner);
      const safeRepo = encodeURIComponent(repo);
      const response = await fetch(
        `${API_BASE}/repos/${safeOwner}/${safeRepo}/branches`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        }
      );
      if (!response.ok) {
        throw new Error('Unable to load branches for the selected repository.');
      }
      const data = (await response.json()) as { branches: GitHubBranch[] };
      return data.branches;
    },

    async pushApprovedChanges(
      request: GitHubCommitRequest
    ): Promise<GitHubCommitResult> {
      const response = await fetch(`${API_BASE}/commit`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        return {
          ok: false,
          repository: request.repository,
          branch: request.branch,
          bundleId: request.bundleId,
          commitMessage: request.commitMessage ?? '',
          fileResults: [],
          errorCode: 'API_ERROR',
          errorMessage: text || `GitHub commit request failed (HTTP ${response.status}).`,
        };
      }
      return (await response.json()) as GitHubCommitResult;
    },
  };
}
