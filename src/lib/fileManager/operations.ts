import type { CbpFileEntry } from '../cbp';
import { computeSha256Hex } from './hash';
import { validateWorkspaceSafety } from './safety';
import type {
  PlannedFileOperation,
  WorkspaceFileSnapshot,
} from './types';

function countExactOccurrences(source: string, target: string): number {
  if (target.length === 0) return 0;
  let count = 0;
  let offset = 0;
  while (offset <= source.length) {
    const index = source.indexOf(target, offset);
    if (index === -1) break;
    count++;
    offset = index + Math.max(1, target.length);
  }
  return count;
}

export interface PlanOperationContext {
  bundleId: string;
  projectId: string;
  workspaceRoot: string;
  extraProtectedPaths?: ReadonlyArray<string>;
}

export async function planFileOperation(
  entry: CbpFileEntry,
  snapshot: WorkspaceFileSnapshot | undefined,
  context: PlanOperationContext
): Promise<PlannedFileOperation> {
  const exists = snapshot !== undefined;
  const previousContent = snapshot?.content;
  const previousHash =
    exists && previousContent !== undefined
      ? await computeSha256Hex(previousContent)
      : null;

  const safetyConflict = validateWorkspaceSafety(
    entry.path,
    context.workspaceRoot,
    snapshot,
    context.extraProtectedPaths
  );

  if (safetyConflict) {
    return {
      bundleId: context.bundleId,
      projectId: context.projectId,
      path: entry.path,
      operation: entry.operation,
      exists,
      previousHash,
      newHash: null,
      expectedResult: 'Blocked by safety validation.',
      status: 'REJECTED',
      canPrepare: false,
      conflict: safetyConflict,
      warnings: [],
      previousContent,
    };
  }

  switch (entry.operation) {
    case 'CREATE': {
      if (exists) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: true,
          previousHash,
          newHash: null,
          expectedResult: 'Cannot create file because it already exists.',
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'FILE_ALREADY_EXISTS',
            message: `CREATE rejected: "${entry.path}" already exists in the workspace.`,
          },
          warnings: [],
          previousContent,
        };
      }

      const content = entry.content ?? '';
      const newHash = await computeSha256Hex(content);
      return {
        bundleId: context.bundleId,
        projectId: context.projectId,
        path: entry.path,
        operation: entry.operation,
        exists: false,
        previousHash: null,
        newHash,
        expectedResult: 'Create new file in project workspace.',
        status: 'READY',
        canPrepare: true,
        warnings: [],
        preparedContent: content,
      };
    }

    case 'REPLACE': {
      if (!exists || previousContent === undefined) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: false,
          previousHash: null,
          newHash: null,
          expectedResult: 'Cannot replace file because it does not exist.',
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'FILE_NOT_FOUND',
            message: `REPLACE rejected: "${entry.path}" does not exist in the workspace.`,
          },
          warnings: [],
        };
      }

      const content = entry.content ?? '';
      const newHash = await computeSha256Hex(content);
      const warnings =
        previousHash === newHash
          ? ['New content matches existing file content (no effective change).']
          : [];

      return {
        bundleId: context.bundleId,
        projectId: context.projectId,
        path: entry.path,
        operation: entry.operation,
        exists: true,
        previousHash,
        newHash,
        expectedResult: 'Replace entire contents of existing file.',
        status: 'READY',
        canPrepare: true,
        warnings,
        previousContent,
        preparedContent: content,
      };
    }

    case 'APPEND': {
      if (!exists || previousContent === undefined) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: false,
          previousHash: null,
          newHash: null,
          expectedResult: 'Cannot append because the target file does not exist.',
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'FILE_NOT_FOUND',
            message: `APPEND rejected: "${entry.path}" does not exist in the workspace.`,
          },
          warnings: [],
        };
      }

      const addition = entry.content ?? '';
      const combined = `${previousContent}${addition}`;
      const newHash = await computeSha256Hex(combined);

      return {
        bundleId: context.bundleId,
        projectId: context.projectId,
        path: entry.path,
        operation: entry.operation,
        exists: true,
        previousHash,
        newHash,
        expectedResult: 'Append content to the end of the existing file.',
        status: 'READY',
        canPrepare: true,
        warnings: [],
        previousContent,
        preparedContent: combined,
      };
    }

    case 'PATCH': {
      if (!exists || previousContent === undefined) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: false,
          previousHash: null,
          newHash: null,
          expectedResult: 'Cannot patch because the target file does not exist.',
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'FILE_NOT_FOUND',
            message: `PATCH rejected: "${entry.path}" does not exist in the workspace.`,
          },
          warnings: [],
        };
      }

      const patch = entry.patch;
      if (!patch || patch.match.length === 0) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: true,
          previousHash,
          newHash: null,
          expectedResult: 'Cannot patch because matching instructions are missing.',
          status: 'REJECTED',
          canPrepare: false,
          conflict: {
            code: 'PATCH_TARGET_NOT_FOUND',
            message: `PATCH rejected: "${entry.path}" has no match instruction.`,
          },
          warnings: [],
          previousContent,
        };
      }

      const occurrences = countExactOccurrences(previousContent, patch.match);
      if (occurrences === 0) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: true,
          previousHash,
          newHash: null,
          expectedResult: 'Patch target not found in existing file.',
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'PATCH_TARGET_NOT_FOUND',
            message: `PATCH conflict: exact match target was not found in "${entry.path}".`,
          },
          warnings: [],
          previousContent,
        };
      }

      if (occurrences > 1) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: true,
          previousHash,
          newHash: null,
          expectedResult: `Patch target is ambiguous (${occurrences} matches found).`,
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'PATCH_TARGET_AMBIGUOUS',
            message: `PATCH conflict: match target appeared ${occurrences} times in "${entry.path}". A unique match is required.`,
          },
          warnings: [],
          previousContent,
        };
      }

      const targetIndex = previousContent.indexOf(patch.match);
      const patchedContent =
        previousContent.slice(0, targetIndex) +
        patch.replace +
        previousContent.slice(targetIndex + patch.match.length);
      const newHash = await computeSha256Hex(patchedContent);

      return {
        bundleId: context.bundleId,
        projectId: context.projectId,
        path: entry.path,
        operation: entry.operation,
        exists: true,
        previousHash,
        newHash,
        expectedResult: 'Apply targeted patch to unique matched section.',
        status: 'READY',
        canPrepare: true,
        warnings: [],
        previousContent,
        preparedContent: patchedContent,
      };
    }

    case 'DELETE': {
      if (!exists) {
        return {
          bundleId: context.bundleId,
          projectId: context.projectId,
          path: entry.path,
          operation: entry.operation,
          exists: false,
          previousHash: null,
          newHash: null,
          expectedResult: 'Cannot delete file because it does not exist.',
          status: 'CONFLICT',
          canPrepare: false,
          conflict: {
            code: 'FILE_NOT_FOUND',
            message: `DELETE rejected: "${entry.path}" does not exist in the workspace.`,
          },
          warnings: [],
        };
      }

      return {
        bundleId: context.bundleId,
        projectId: context.projectId,
        path: entry.path,
        operation: entry.operation,
        exists: true,
        previousHash,
        newHash: null,
        expectedResult: 'Delete existing file from project workspace.',
        status: 'READY',
        canPrepare: true,
        warnings: ['Destructive operation: verify this file should be deleted.'],
        previousContent,
      };
    }

    default: {
      return {
        bundleId: context.bundleId,
        projectId: context.projectId,
        path: entry.path,
        operation: entry.operation,
        exists,
        previousHash,
        newHash: null,
        expectedResult: 'Unsupported operation.',
        status: 'REJECTED',
        canPrepare: false,
        conflict: {
          code: 'INVALID_OPERATION',
          message: `Unsupported operation "${String(entry.operation)}".`,
        },
        warnings: [],
        previousContent,
      };
    }
  }
}
