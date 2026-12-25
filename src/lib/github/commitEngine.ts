import { computeSha256Hex } from '../fileManager';
import type { ChangePlan } from '../fileManager';
import {
  assertSafeGitHubFilePath,
  buildCommitMessage,
  doesPackageMatchSelectedRepository,
  isRepositoryAuthorized,
  parseRepositoryFullName,
} from './validation';
import type {
  BundleIdStore,
  GitHubApiAdapter,
  GitHubCommitResult,
  GitHubPushFileResult,
  GitHubRepository,
} from './types';

export function createInMemoryBundleIdStore(initialIds: string[] = []): BundleIdStore {
  const store = new Set<string>(initialIds);
  return {
    has(bundleId: string) {
      return store.has(bundleId);
    },
    record(bundleId: string) {
      store.add(bundleId);
    },
  };
}

export interface ApplyChangePlanParams {
  plan: ChangePlan;
  selectedRepository: string;
  selectedBranch: string;
  explicitUserConfirmed: boolean;
  authorizedRepositories: ReadonlyArray<GitHubRepository>;
  adapter: GitHubApiAdapter;
  bundleIdStore?: BundleIdStore;
  repoAllowlist?: ReadonlyArray<string>;
}

/**
 * Applies an explicitly APPROVED Phase 3 ChangePlan to GitHub via the injected adapter.
 * Enforces repository authorization, no silent overrides, duplicate bundle prevention,
 * remote SHA/hash conflict detection, and per-file result reporting.
 */
export async function applyApprovedChangePlanToGitHub(
  params: ApplyChangePlanParams
): Promise<GitHubCommitResult> {
  const {
    plan,
    selectedRepository,
    selectedBranch,
    explicitUserConfirmed,
    authorizedRepositories,
    adapter,
    bundleIdStore,
    repoAllowlist,
  } = params;

  const commitMessage = buildCommitMessage(
    plan.projectName,
    plan.projectId,
    plan.bundleId,
    plan.operations.length
  );

  if (!explicitUserConfirmed) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'CONFIRMATION_REQUIRED',
      errorMessage: 'Explicit user confirmation of repository and branch is required before pushing.',
    };
  }

  if (plan.lifecycleState !== 'APPROVED' || !plan.canApprove) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'PLAN_NOT_APPROVED',
      errorMessage: 'Only an explicitly APPROVED, conflict-free change plan can be pushed to GitHub.',
    };
  }

  const parsedRepo = parseRepositoryFullName(selectedRepository);
  if (!parsedRepo) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'INVALID_REPOSITORY',
      errorMessage: 'Selected repository must follow the "owner/repository" format.',
    };
  }

  if (!doesPackageMatchSelectedRepository(plan.repository, selectedRepository)) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'REPOSITORY_MISMATCH',
      errorMessage: `Package targets "${plan.repository}", which does not match your selected repository "${selectedRepository}". Silent overrides are blocked.`,
    };
  }

  if (
    !isRepositoryAuthorized(
      selectedRepository,
      authorizedRepositories,
      repoAllowlist
    )
  ) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'UNAUTHORIZED_REPOSITORY',
      errorMessage: `Repository "${selectedRepository}" is not authorized for write access by this GitHub connection.`,
    };
  }

  if (!selectedBranch.trim()) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'INVALID_BRANCH',
      errorMessage: 'A valid target branch must be selected.',
    };
  }

  if (bundleIdStore?.has(plan.bundleId)) {
    return {
      ok: false,
      repository: selectedRepository,
      branch: selectedBranch,
      bundleId: plan.bundleId,
      commitMessage,
      fileResults: [],
      errorCode: 'DUPLICATE_BUNDLE',
      errorMessage: `Bundle ID "${plan.bundleId}" has already been committed. Duplicate commits are blocked.`,
    };
  }

  const fileResults: GitHubPushFileResult[] = [];
  let lastCommitSha: string | undefined;
  let lastCommitUrl: string | undefined;

  for (const op of plan.operations) {
    const pathError = assertSafeGitHubFilePath(op.path);
    if (pathError) {
      fileResults.push({
        path: op.path,
        operation: op.operation,
        status: 'FAILED',
        message: `Blocked unsafe path: ${pathError}`,
      });
      continue;
    }

    try {
      const remoteFile = await adapter.getFile(
        parsedRepo.owner,
        parsedRepo.repo,
        op.path,
        selectedBranch
      );

      if (op.operation === 'CREATE') {
        if (remoteFile) {
          fileResults.push({
            path: op.path,
            operation: op.operation,
            status: 'CONFLICT',
            message: `Remote file "${op.path}" already exists on branch "${selectedBranch}".`,
          });
          continue;
        }

        const res = await adapter.putFile({
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          path: op.path,
          branch: selectedBranch,
          content: op.preparedContent ?? '',
          message: commitMessage,
        });
        lastCommitSha = res.commitSha;
        lastCommitUrl = res.commitUrl;
        fileResults.push({
          path: op.path,
          operation: op.operation,
          status: 'SUCCESS',
          sha: res.sha,
          commitUrl: res.commitUrl,
          message: 'Created on GitHub.',
        });
        continue;
      }

      // All remaining operations require the remote file to exist
      if (!remoteFile) {
        fileResults.push({
          path: op.path,
          operation: op.operation,
          status: 'CONFLICT',
          message: `Remote file "${op.path}" was not found on branch "${selectedBranch}".`,
        });
        continue;
      }

      // Detect unexpected remote modification compared to the approved plan hash
      if (op.previousHash) {
        const remoteHash = await computeSha256Hex(remoteFile.content);
        if (remoteHash !== op.previousHash) {
          fileResults.push({
            path: op.path,
            operation: op.operation,
            status: 'CONFLICT',
            sha: remoteFile.sha,
            message: `Remote file "${op.path}" changed since the change plan was prepared. Refusing to overwrite silently.`,
          });
          continue;
        }
      }

      if (op.operation === 'DELETE') {
        const res = await adapter.deleteFile({
          owner: parsedRepo.owner,
          repo: parsedRepo.repo,
          path: op.path,
          branch: selectedBranch,
          message: commitMessage,
          sha: remoteFile.sha,
        });
        lastCommitSha = res.commitSha;
        lastCommitUrl = res.commitUrl;
        fileResults.push({
          path: op.path,
          operation: op.operation,
          status: 'SUCCESS',
          sha: remoteFile.sha,
          commitUrl: res.commitUrl,
          message: 'Deleted on GitHub.',
        });
        continue;
      }

      // REPLACE, APPEND, PATCH use preparedContent from the approved ChangePlan
      const res = await adapter.putFile({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        path: op.path,
        branch: selectedBranch,
        content: op.preparedContent ?? '',
        message: commitMessage,
        sha: remoteFile.sha,
      });
      lastCommitSha = res.commitSha;
      lastCommitUrl = res.commitUrl;
      fileResults.push({
        path: op.path,
        operation: op.operation,
        status: 'SUCCESS',
        sha: res.sha,
        commitUrl: res.commitUrl,
        message: `${op.operation} committed to GitHub.`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'GitHub API request failed.';
      const isShaConflict = /409|conflict|sha/i.test(msg);
      fileResults.push({
        path: op.path,
        operation: op.operation,
        status: isShaConflict ? 'CONFLICT' : 'FAILED',
        message: msg,
      });
    }
  }

  const allSucceeded =
    fileResults.length > 0 &&
    fileResults.every((result) => result.status === 'SUCCESS');

  if (allSucceeded && bundleIdStore) {
    bundleIdStore.record(plan.bundleId);
  }

  return {
    ok: allSucceeded,
    repository: selectedRepository,
    branch: selectedBranch,
    bundleId: plan.bundleId,
    commitSha: lastCommitSha,
    commitUrl: lastCommitUrl,
    commitMessage,
    fileResults,
    errorCode: allSucceeded ? undefined : 'PARTIAL_OR_FAILED_COMMIT',
    errorMessage: allSucceeded
      ? undefined
      : 'One or more file operations failed or hit a remote conflict.',
  };
}
