import type { CbpOperation } from '../cbp';

export type GitHubUiConnectionState =
  | 'not_connected'
  | 'configuration_required'
  | 'connected'
  | 'repository_selected'
  | 'awaiting_approval'
  | 'push_in_progress'
  | 'push_successful'
  | 'push_failed';

export interface GitHubAuthStatus {
  configured: boolean;
  connected: boolean;
  state: 'configuration_required' | 'not_connected' | 'connected';
  accountLogin?: string;
  installationId?: string;
  message?: string;
  missingEnvVars?: string[];
}

export interface GitHubRepository {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  permissions?: {
    pull: boolean;
    push: boolean;
  };
}

export interface GitHubBranch {
  name: string;
  sha: string;
  isDefault: boolean;
  protected: boolean;
}

export interface GitHubRemoteFile {
  path: string;
  sha: string;
  content: string;
}

export interface GitHubPushFileResult {
  path: string;
  operation: CbpOperation;
  status: 'SUCCESS' | 'FAILED' | 'CONFLICT' | 'SKIPPED';
  sha?: string;
  commitUrl?: string;
  message: string;
}

export interface GitHubCommitRequest {
  repository: string;
  branch: string;
  baseBranch?: string;
  bundleId: string;
  projectId: string;
  projectName: string;
  explicitUserConfirmed: boolean;
  commitMessage?: string;
  files: Array<{
    path: string;
    operation: CbpOperation;
    previousHash: string | null;
    newHash: string | null;
    preparedContent?: string;
  }>;
}

export interface GitHubCommitResult {
  ok: boolean;
  repository: string;
  branch: string;
  bundleId: string;
  commitSha?: string;
  commitUrl?: string;
  commitMessage: string;
  fileResults: GitHubPushFileResult[];
  errorCode?: string;
  errorMessage?: string;
}

export interface GitHubApiAdapter {
  getAuthorizedRepositories(): Promise<GitHubRepository[]>;
  getBranches(owner: string, repo: string, defaultBranch: string): Promise<GitHubBranch[]>;
  getFile(
    owner: string,
    repo: string,
    path: string,
    branch: string
  ): Promise<GitHubRemoteFile | null>;
  putFile(params: {
    owner: string;
    repo: string;
    path: string;
    branch: string;
    content: string;
    message: string;
    sha?: string;
  }): Promise<{ sha: string; commitSha: string; commitUrl: string }>;
  deleteFile(params: {
    owner: string;
    repo: string;
    path: string;
    branch: string;
    message: string;
    sha: string;
  }): Promise<{ commitSha: string; commitUrl: string }>;
}

export interface BundleIdStore {
  has(bundleId: string): boolean;
  record(bundleId: string): void;
}
