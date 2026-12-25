import { createCbpError } from './errors';
import { parseRawCbpPackage } from './parser';
import { normalizePathKey, validateFilePath } from './pathValidation';
import { cbpPackageSchema } from './schemas';
import type { CbpError, CbpParseResult, DuplicateBundleIdChecker } from './types';

function mapZodIssueToError(pathSegments: ReadonlyArray<string | number>, message: string): CbpError {
  const top = pathSegments[0];

  if (top === 'protocol') {
    return createCbpError('UNSUPPORTED_PROTOCOL', message, { field: 'PROTOCOL' });
  }
  if (top === 'protocolVersion') {
    return createCbpError('UNSUPPORTED_PROTOCOL_VERSION', message, {
      field: 'PROTOCOL_VERSION',
    });
  }
  if (top === 'bundleId') {
    return createCbpError('INVALID_BUNDLE_ID', message, { field: 'BUNDLE_ID' });
  }
  if (top === 'projectId') {
    return createCbpError('INVALID_PROJECT_ID', message, { field: 'PROJECT_ID' });
  }
  if (top === 'projectName') {
    return createCbpError('INVALID_PROJECT_NAME', message, { field: 'PROJECT_NAME' });
  }
  if (top === 'repository') {
    return createCbpError('INVALID_REPOSITORY', message, { field: 'REPOSITORY' });
  }
  if (top === 'branch') {
    return createCbpError('INVALID_BRANCH', message, { field: 'BRANCH' });
  }
  if (top === 'publish') {
    return createCbpError('INVALID_PUBLISH', message, { field: 'PUBLISH' });
  }
  if (top === 'totalBytes') {
    return createCbpError('PACKAGE_TOO_LARGE', message);
  }
  if (top === 'files' && pathSegments.length === 1) {
    return createCbpError('TOO_MANY_FILES', message, { field: 'files' });
  }
  return createCbpError('VALIDATION_ERROR', message, {
    field: pathSegments.length > 0 ? pathSegments.join('.') : undefined,
  });
}

export interface ParseCbpOptions {
  duplicateBundleIdChecker?: DuplicateBundleIdChecker;
}

/**
 * Parses and validates a CBP v1.0 text package locally without executing code,
 * writing files, or contacting any external service.
 */
export function parseAndValidateCbpPackage(
  input: string,
  options: ParseCbpOptions = {}
): CbpParseResult {
  const rawResult = parseRawCbpPackage(input);
  if (!rawResult.ok || !rawResult.raw) {
    return { ok: false, errors: rawResult.errors };
  }

  const errors: CbpError[] = [];

  // Validate schema with Zod
  const schemaResult = cbpPackageSchema.safeParse(rawResult.raw);
  if (!schemaResult.success) {
    for (const issue of schemaResult.error.issues) {
      errors.push(mapZodIssueToError(issue.path, issue.message));
    }
  }

  // Validate file paths & duplicates
  const seenPaths = new Set<string>();
  for (const file of rawResult.raw.files) {
    const pathError = validateFilePath(file.path);
    if (pathError) {
      errors.push(pathError);
      continue;
    }

    const key = normalizePathKey(file.path);
    if (seenPaths.has(key)) {
      errors.push(
        createCbpError(
          'DUPLICATE_PATH',
          `Duplicate file path "${file.path}" detected in the same package.`,
          { field: 'PATH', filePath: file.path }
        )
      );
    } else {
      seenPaths.add(key);
    }
  }

  if (errors.length > 0 || !schemaResult.success) {
    return { ok: false, errors };
  }

  // Optional synchronous duplicate bundle ID hook for future persistence layer
  if (options.duplicateBundleIdChecker) {
    const exists = options.duplicateBundleIdChecker.hasBundleId(
      schemaResult.data.bundleId
    );
    if (exists === true) {
      return {
        ok: false,
        errors: [
          createCbpError(
            'DUPLICATE_BUNDLE_ID',
            `Bundle ID "${schemaResult.data.bundleId}" has already been processed.`,
            { field: 'BUNDLE_ID' }
          ),
        ],
      };
    }
  }

  return {
    ok: true,
    package: schemaResult.data,
  };
}
