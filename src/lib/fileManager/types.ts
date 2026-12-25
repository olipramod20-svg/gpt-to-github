import type { CbpOperation } from '../cbp';

export type ChangePlanLifecycleState = 'PREPARED' | 'APPROVED' | 'CANCELLED';

export type PlannedOperationStatus = 'READY' | 'CONFLICT' | 'REJECTED';

export type FileOperationConflictCode =
  | 'FILE_ALREADY_EXISTS'
  | 'FILE_NOT_FOUND'
  | 'PATCH_TARGET_NOT_FOUND'
  | 'PATCH_TARGET_AMBIGUOUS'
  | 'INVALID_OPERATION'
  | 'UNSAFE_PATH'
  | 'WORKSPACE_ESCAPE'
  | 'SYMLINK_ESCAPE'
  | 'PROTECTED_FILE'
  | 'DUPLICATE_OPERATION';

export interface FileOperationConflict {
  code: FileOperationConflictCode;
  message: string;
}

export interface WorkspaceFileSnapshot {
  path: string;
  content: string;
  isSymlink?: boolean;
  symlinkTarget?: string;
  isProtected?: boolean;
}

export interface ProjectWorkspace {
  projectId: string;
  rootPath: string;
  files: ReadonlyMap<string, WorkspaceFileSnapshot>;
  protectedPaths?: ReadonlyArray<string>;
}

export interface PlannedFileOperation {
  bundleId: string;
  projectId: string;
  path: string;
  operation: CbpOperation;
  exists: boolean;
  previousHash: string | null;
  newHash: string | null;
  expectedResult: string;
  status: PlannedOperationStatus;
  canPrepare: boolean;
  conflict?: FileOperationConflict;
  warnings: string[];
  previousContent?: string;
  preparedContent?: string;
}

export interface ChangePlan {
  planId: string;
  bundleId: string;
  projectId: string;
  projectName: string;
  repository: string;
  branch: string;
  publishRequested: boolean;
  lifecycleState: ChangePlanLifecycleState;
  operations: PlannedFileOperation[];
  hasConflicts: boolean;
  hasErrors: boolean;
  canApprove: boolean;
  createdAt: string;
  approvedAt?: string;
  cancelledAt?: string;
  applied: false;
}

export interface CreateChangePlanOptions {
  protectedPaths?: ReadonlyArray<string>;
  workspaceRoot?: string;
  now?: Date;
}
