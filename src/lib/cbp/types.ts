export const CBP_PROTOCOL = 'CBP' as const;
export const CBP_SUPPORTED_VERSIONS = ['1.0'] as const;
export type CbpProtocolVersion = (typeof CBP_SUPPORTED_VERSIONS)[number];

export const CBP_OPERATIONS = [
  'CREATE',
  'REPLACE',
  'PATCH',
  'APPEND',
  'DELETE',
] as const;

export type CbpOperation = (typeof CBP_OPERATIONS)[number];

export const CBP_MARKERS = {
  PACKAGE_START: '<<<CBP_PACKAGE_START>>>',
  PACKAGE_END: '<<<CBP_PACKAGE_END>>>',
  FILE_START: '<<<CBP_FILE_START>>>',
  FILE_END: '<<<CBP_FILE_END>>>',
  CONTENT_START: '<<<CBP_CONTENT_START>>>',
  CONTENT_END: '<<<CBP_CONTENT_END>>>',
  MATCH_START: '<<<CBP_MATCH_START>>>',
  MATCH_END: '<<<CBP_MATCH_END>>>',
  REPLACE_START: '<<<CBP_REPLACE_START>>>',
  REPLACE_END: '<<<CBP_REPLACE_END>>>',
} as const;

export const CBP_LIMITS = {
  MAX_PACKAGE_BYTES: 512 * 1024, // 512 KiB
  MAX_FILES: 50,
  MAX_FILE_CONTENT_BYTES: 200 * 1024, // 200 KiB
  MIN_BUNDLE_ID_LENGTH: 3,
  MAX_BUNDLE_ID_LENGTH: 100,
  MIN_PROJECT_ID_LENGTH: 2,
  MAX_PROJECT_ID_LENGTH: 80,
  MIN_PROJECT_NAME_LENGTH: 1,
  MAX_PROJECT_NAME_LENGTH: 120,
  MAX_REPO_LENGTH: 200,
  MAX_BRANCH_LENGTH: 120,
  MAX_PATH_LENGTH: 260,
} as const;

export interface CbpPatchInstruction {
  match: string;
  replace: string;
}

export interface CbpFileEntry {
  path: string;
  operation: CbpOperation;
  content?: string;
  patch?: CbpPatchInstruction;
  contentBytes: number;
}

export interface CbpPackageHeader {
  protocol: typeof CBP_PROTOCOL;
  protocolVersion: CbpProtocolVersion;
  bundleId: string;
  projectId: string;
  projectName: string;
  repository: string;
  branch: string;
  publish: boolean;
}

export interface CbpPackage extends CbpPackageHeader {
  files: CbpFileEntry[];
  totalBytes: number;
}

export interface CbpError {
  code: string;
  message: string;
  field?: string;
  filePath?: string;
  line?: number;
}

export type CbpParseResult =
  | {
      ok: true;
      package: CbpPackage;
    }
  | {
      ok: false;
      errors: CbpError[];
    };

/**
 * Extension point for future persistent duplicate bundle ID checks.
 * Phase 2 runs purely in memory and does not persist bundle IDs.
 */
export interface DuplicateBundleIdChecker {
  hasBundleId(bundleId: string): boolean | Promise<boolean>;
}
