export {
  createInMemoryWorkspace,
  prepareChangePlan,
  approveChangePlan,
  cancelChangePlan,
} from './planner';
export { planFileOperation } from './operations';
export {
  DEFAULT_PROTECTED_CONFIG_PATHS,
  isProtectedConfigPath,
  validateWorkspaceSafety,
} from './safety';
export { computeSha256Hex, formatShortHash } from './hash';
export type {
  ChangePlanLifecycleState,
  PlannedOperationStatus,
  FileOperationConflictCode,
  FileOperationConflict,
  WorkspaceFileSnapshot,
  ProjectWorkspace,
  PlannedFileOperation,
  ChangePlan,
  CreateChangePlanOptions,
} from './types';
