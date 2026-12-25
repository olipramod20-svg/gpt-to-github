import { validateFilePath } from '../cbp';
import type { GitHubRepository } from './types';

export const DEFAULT_SYNC_BRANCH = 'bridge-sync' as const;

export function parseRepositoryFullName(
  fullName: string
): { owner: string; repo: string } | null {
  const trimmed = fullName.trim();
  const parts = trimmed.split('/');
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!owner || !repo) return null;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) return null;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..' || repo.endsWith('.git')) {
    return null;
  }
  return { owner, repo };
}

export function isRepositoryAuthorized(
  repositoryFullName: string,
  authorizedRepos: ReadonlyArray<GitHubRepository>,
  allowlist?: ReadonlyArray<string>
): boolean {
  const target = repositoryFullName.trim().toLowerCase();
  const match = authorizedRepos.find(
    (repo) => repo.fullName.toLowerCase() === target
  );
  if (!match) return false;
  if (match.permissions && !match.permissions.push) return false;
  if (allowlist && allowlist.length > 0) {
    return allowlist.some((allowed) => allowed.trim().toLowerCase() === target);
  }
  return true;
}

export function doesPackageMatchSelectedRepository(
  packageRepository: string,
  selectedRepository: string
): boolean {
  return (
    packageRepository.trim().toLowerCase() ===
    selectedRepository.trim().toLowerCase()
  );
}

export function buildCommitMessage(
  projectName: string,
  projectId: string,
  bundleId: string,
  fileCount: number
): string {
  const safeProject = projectName.replace(/[\r\n]+/g, ' ').trim();
  const safeProjectId = projectId.replace(/[\r\n]+/g, '').trim();
  const safeBundleId = bundleId.replace(/[\r\n]+/g, '').trim();
  const noun = fileCount === 1 ? 'file' : 'files';
  return `bridge(${safeProjectId}): apply ${fileCount} ${noun} for ${safeProject} [${safeBundleId}]`;
}

export function assertSafeGitHubFilePath(path: string): string | null {
  const err = validateFilePath(path);
  return err ? err.message : null;
}
