import { normalizePathKey } from '../cbp';
import type { CbpPackage } from '../cbp';
import { planFileOperation } from './operations';
import type {
  ChangePlan,
  CreateChangePlanOptions,
  PlannedFileOperation,
  ProjectWorkspace,
  WorkspaceFileSnapshot,
} from './types';

export function createInMemoryWorkspace(
  projectId: string,
  initialFiles: Record<string, string | WorkspaceFileSnapshot> = {},
  rootPath = '/workspace/project',
  protectedPaths?: ReadonlyArray<string>
): ProjectWorkspace {
  const files = new Map<string, WorkspaceFileSnapshot>();
  for (const [path, value] of Object.entries(initialFiles)) {
    const key = normalizePathKey(path);
    if (typeof value === 'string') {
      files.set(key, { path, content: value });
    } else {
      files.set(key, value);
    }
  }
  return {
    projectId,
    rootPath,
    files,
    protectedPaths,
  };
}

/**
 * Prepares a safe, in-memory ChangePlan from a validated CBP package and workspace snapshot.
 * Does NOT write files, execute code, run shell commands, or contact GitHub.
 */
export async function prepareChangePlan(
  cbpPackage: CbpPackage,
  workspace: ProjectWorkspace,
  options: CreateChangePlanOptions = {}
): Promise<ChangePlan> {
  const now = options.now ?? new Date();
  const workspaceRoot = options.workspaceRoot ?? workspace.rootPath;
  const extraProtectedPaths = [
    ...(workspace.protectedPaths ?? []),
    ...(options.protectedPaths ?? []),
  ];

  const seenPaths = new Set<string>();
  const operations: PlannedFileOperation[] = [];

  for (const entry of cbpPackage.files) {
    const key = normalizePathKey(entry.path);
    const snapshot = workspace.files.get(key);

    if (seenPaths.has(key)) {
      operations.push({
        bundleId: cbpPackage.bundleId,
        projectId: cbpPackage.projectId,
        path: entry.path,
        operation: entry.operation,
        exists: snapshot !== undefined,
        previousHash: null,
        newHash: null,
        expectedResult: 'Duplicate operation on the same file path.',
        status: 'REJECTED',
        canPrepare: false,
        conflict: {
          code: 'DUPLICATE_OPERATION',
          message: `Duplicate operation targeting "${entry.path}" in the same package.`,
        },
        warnings: [],
      });
      continue;
    }

    seenPaths.add(key);

    const planned = await planFileOperation(entry, snapshot, {
      bundleId: cbpPackage.bundleId,
      projectId: cbpPackage.projectId,
      workspaceRoot,
      extraProtectedPaths,
    });
    operations.push(planned);
  }

  const hasConflicts = operations.some((op) => op.status === 'CONFLICT');
  const hasErrors = operations.some((op) => op.status === 'REJECTED');
  const canApprove = !hasConflicts && !hasErrors && operations.length > 0;

  return {
    planId: `plan-${cbpPackage.bundleId}-${now.getTime()}`,
    bundleId: cbpPackage.bundleId,
    projectId: cbpPackage.projectId,
    projectName: cbpPackage.projectName,
    repository: cbpPackage.repository,
    branch: cbpPackage.branch,
    publishRequested: cbpPackage.publish,
    lifecycleState: 'PREPARED',
    operations,
    hasConflicts,
    hasErrors,
    canApprove,
    createdAt: now.toISOString(),
    applied: false,
  };
}

/**
 * Transitions a clean, conflict-free ChangePlan to APPROVED in memory.
 * Never writes files or pushes to GitHub in Phase 3.
 */
export function approveChangePlan(plan: ChangePlan, now = new Date()): ChangePlan {
  if (plan.lifecycleState === 'CANCELLED') {
    throw new Error('Cannot approve a cancelled change plan.');
  }
  if (!plan.canApprove) {
    throw new Error(
      'Cannot approve a change plan that contains conflicts or validation errors.'
    );
  }
  if (plan.lifecycleState === 'APPROVED') {
    return plan;
  }
  return {
    ...plan,
    lifecycleState: 'APPROVED',
    approvedAt: now.toISOString(),
  };
}

/**
 * Cancels a prepared or approved in-memory ChangePlan.
 */
export function cancelChangePlan(plan: ChangePlan, now = new Date()): ChangePlan {
  if (plan.lifecycleState === 'CANCELLED') {
    return plan;
  }
  return {
    ...plan,
    lifecycleState: 'CANCELLED',
    canApprove: false,
    cancelledAt: now.toISOString(),
  };
}
