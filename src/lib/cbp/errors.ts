import type { CbpError } from './types';

export type CbpErrorCode =
  | 'EMPTY_PACKAGE'
  | 'PACKAGE_TOO_LARGE'
  | 'INVALID_ENCODING'
  | 'MISSING_START_MARKER'
  | 'MISSING_END_MARKER'
  | 'DUPLICATE_MARKER'
  | 'MALFORMED_MARKER'
  | 'UNEXPECTED_OUTSIDE_CONTENT'
  | 'MALFORMED_HEADER'
  | 'DUPLICATE_HEADER_FIELD'
  | 'UNKNOWN_HEADER_FIELD'
  | 'MISSING_HEADER_FIELD'
  | 'UNSUPPORTED_PROTOCOL'
  | 'UNSUPPORTED_PROTOCOL_VERSION'
  | 'INVALID_BUNDLE_ID'
  | 'DUPLICATE_BUNDLE_ID'
  | 'INVALID_PROJECT_ID'
  | 'INVALID_PROJECT_NAME'
  | 'INVALID_REPOSITORY'
  | 'INVALID_BRANCH'
  | 'INVALID_PUBLISH'
  | 'NO_FILES'
  | 'TOO_MANY_FILES'
  | 'MALFORMED_FILE_ENTRY'
  | 'MISSING_FILE_FIELD'
  | 'DUPLICATE_FILE_FIELD'
  | 'UNKNOWN_FILE_FIELD'
  | 'INVALID_OPERATION'
  | 'INVALID_PATH'
  | 'UNSAFE_PATH'
  | 'DUPLICATE_PATH'
  | 'MISSING_CONTENT'
  | 'CONTENT_TOO_LARGE'
  | 'UNEXPECTED_CONTENT'
  | 'INVALID_PATCH_FORMAT'
  | 'VALIDATION_ERROR';

export interface CbpErrorOptions {
  field?: string;
  filePath?: string;
  line?: number;
}

export function createCbpError(
  code: CbpErrorCode,
  message: string,
  options: CbpErrorOptions = {}
): CbpError {
  const error: CbpError = { code, message };
  if (options.field !== undefined) error.field = options.field;
  if (options.filePath !== undefined) error.filePath = options.filePath;
  if (options.line !== undefined) error.line = options.line;
  return error;
}

export function formatCbpError(error: CbpError): string {
  const contextParts: string[] = [];
  if (error.filePath) contextParts.push(`file "${error.filePath}"`);
  if (error.field) contextParts.push(`field "${error.field}"`);
  if (error.line !== undefined) contextParts.push(`line ${error.line}`);
  const prefix = contextParts.length > 0 ? `[${contextParts.join(', ')}] ` : '';
  return `${prefix}${error.message}`;
}
