import { createCbpError } from './errors';
import {
  CBP_LIMITS,
  CBP_MARKERS,
  CBP_OPERATIONS,
} from './types';
import type {
  CbpError,
  CbpFileEntry,
  CbpOperation,
  CbpPatchInstruction,
} from './types';

export interface RawParsedPackage {
  protocol?: string;
  protocolVersion?: string;
  bundleId?: string;
  projectId?: string;
  projectName?: string;
  repository?: string;
  branch?: string;
  publishRaw?: string;
  publish?: boolean;
  files: CbpFileEntry[];
  totalBytes: number;
}

export interface RawParseOutcome {
  ok: boolean;
  raw?: RawParsedPackage;
  errors: CbpError[];
}

const REQUIRED_HEADER_KEYS = [
  'PROTOCOL',
  'PROTOCOL_VERSION',
  'BUNDLE_ID',
  'PROJECT_ID',
  'PROJECT_NAME',
  'REPOSITORY',
  'BRANCH',
  'PUBLISH',
] as const;

type HeaderKey = (typeof REQUIRED_HEADER_KEYS)[number];
const HEADER_KEY_SET = new Set<string>(REQUIRED_HEADER_KEYS);
const FILE_KEY_SET = new Set<string>(['PATH', 'OPERATION']);
const OPERATION_SET = new Set<string>(CBP_OPERATIONS);

const textEncoder = new TextEncoder();

export function getUtf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

function hasInvalidTextEncoding(text: string): boolean {
  if (text.includes('\0')) {
    return true;
  }
  // Reject lone UTF-16 surrogates, which cannot be represented as valid UTF-8
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return true;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function parseKeyValueLine(
  line: string
): { key: string; value: string } | null {
  const separatorIndex = line.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }
  const key = line.slice(0, separatorIndex).trim();
  const value = line.slice(separatorIndex + 1).trim();
  if (!/^[A-Z_]+$/.test(key)) {
    return null;
  }
  return { key, value };
}

function parsePatchContent(
  contentLines: string[],
  startLineNumber: number,
  filePath: string
): { patch?: CbpPatchInstruction; errors: CbpError[] } {
  const errors: CbpError[] = [];

  const matchStartIndices: number[] = [];
  const matchEndIndices: number[] = [];
  const replaceStartIndices: number[] = [];
  const replaceEndIndices: number[] = [];

  contentLines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed === CBP_MARKERS.MATCH_START) matchStartIndices.push(idx);
    else if (trimmed === CBP_MARKERS.MATCH_END) matchEndIndices.push(idx);
    else if (trimmed === CBP_MARKERS.REPLACE_START) replaceStartIndices.push(idx);
    else if (trimmed === CBP_MARKERS.REPLACE_END) replaceEndIndices.push(idx);
  });

  if (
    matchStartIndices.length !== 1 ||
    matchEndIndices.length !== 1 ||
    replaceStartIndices.length !== 1 ||
    replaceEndIndices.length !== 1
  ) {
    errors.push(
      createCbpError(
        'INVALID_PATCH_FORMAT',
        `PATCH content must include exactly one ${CBP_MARKERS.MATCH_START}/${CBP_MARKERS.MATCH_END} block and one ${CBP_MARKERS.REPLACE_START}/${CBP_REPLACE_END_TEXT} block.`,
        { filePath, line: startLineNumber }
      )
    );
    return { errors };
  }

  const mStart = matchStartIndices[0];
  const mEnd = matchEndIndices[0];
  const rStart = replaceStartIndices[0];
  const rEnd = replaceEndIndices[0];

  if (!(mStart < mEnd && mEnd < rStart && rStart < rEnd)) {
    errors.push(
      createCbpError(
        'INVALID_PATCH_FORMAT',
        'PATCH markers must appear in order: MATCH_START, MATCH_END, REPLACE_START, REPLACE_END.',
        { filePath, line: startLineNumber }
      )
    );
    return { errors };
  }

  // Ensure no unexpected non-empty lines exist outside match/replace blocks
  const outsideLines = [
    ...contentLines.slice(0, mStart),
    ...contentLines.slice(mEnd + 1, rStart),
    ...contentLines.slice(rEnd + 1),
  ];
  if (outsideLines.some((l) => l.trim().length > 0)) {
    errors.push(
      createCbpError(
        'INVALID_PATCH_FORMAT',
        'PATCH content must not include stray text outside the MATCH and REPLACE blocks.',
        { filePath, line: startLineNumber }
      )
    );
    return { errors };
  }

  const matchText = contentLines.slice(mStart + 1, mEnd).join('\n');
  const replaceText = contentLines.slice(rStart + 1, rEnd).join('\n');

  if (matchText.length === 0) {
    errors.push(
      createCbpError(
        'INVALID_PATCH_FORMAT',
        'PATCH match block must not be empty.',
        { filePath, line: startLineNumber + mStart }
      )
    );
    return { errors };
  }

  return {
    patch: { match: matchText, replace: replaceText },
    errors,
  };
}

const CBP_REPLACE_END_TEXT = CBP_MARKERS.REPLACE_END;

function parseFileBlock(
  lines: string[],
  startLineNumber: number
): { file?: CbpFileEntry; errors: CbpError[] } {
  const errors: CbpError[] = [];
  const meta = new Map<string, string>();
  let contentStartIdx = -1;
  let contentEndIdx = -1;
  let extraContentMarker = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const absoluteLine = startLineNumber + i;

    if (
      trimmed === CBP_MARKERS.PACKAGE_START ||
      trimmed === CBP_MARKERS.PACKAGE_END ||
      trimmed === CBP_MARKERS.FILE_START ||
      trimmed === CBP_MARKERS.FILE_END
    ) {
      errors.push(
        createCbpError(
          'MALFORMED_MARKER',
          `Unexpected marker "${trimmed}" inside file block.`,
          { line: absoluteLine }
        )
      );
      return { errors };
    }

    if (trimmed === CBP_MARKERS.CONTENT_START) {
      if (contentStartIdx !== -1) {
        extraContentMarker = true;
        errors.push(
          createCbpError(
            'DUPLICATE_MARKER',
            `Duplicate ${CBP_MARKERS.CONTENT_START} marker in file block.`,
            { line: absoluteLine }
          )
        );
      } else {
        contentStartIdx = i;
      }
      continue;
    }

    if (trimmed === CBP_MARKERS.CONTENT_END) {
      if (contentEndIdx !== -1) {
        extraContentMarker = true;
        errors.push(
          createCbpError(
            'DUPLICATE_MARKER',
            `Duplicate ${CBP_MARKERS.CONTENT_END} marker in file block.`,
            { line: absoluteLine }
          )
        );
      } else if (contentStartIdx === -1) {
        extraContentMarker = true;
        errors.push(
          createCbpError(
            'MALFORMED_MARKER',
            `Found ${CBP_MARKERS.CONTENT_END} without a matching ${CBP_MARKERS.CONTENT_START}.`,
            { line: absoluteLine }
          )
        );
      } else {
        contentEndIdx = i;
      }
      continue;
    }

    // Outside the content block, lines must be blank or valid file metadata KEY: value
    if (contentStartIdx === -1 || contentEndIdx !== -1) {
      if (trimmed.length === 0) continue;

      if (contentEndIdx !== -1) {
        errors.push(
          createCbpError(
            'MALFORMED_FILE_ENTRY',
            'Unexpected content after the content end marker inside file block.',
            { line: absoluteLine }
          )
        );
        continue;
      }

      const parsed = parseKeyValueLine(trimmed);
      if (!parsed) {
        errors.push(
          createCbpError(
            'MALFORMED_FILE_ENTRY',
            `Malformed file metadata line: "${trimmed}". Expected "KEY: value".`,
            { line: absoluteLine }
          )
        );
        continue;
      }

      if (!FILE_KEY_SET.has(parsed.key)) {
        errors.push(
          createCbpError(
            'UNKNOWN_FILE_FIELD',
            `Unknown file metadata field "${parsed.key}".`,
            { field: parsed.key, line: absoluteLine }
          )
        );
        continue;
      }

      if (meta.has(parsed.key)) {
        errors.push(
          createCbpError(
            'DUPLICATE_FILE_FIELD',
            `Duplicate file metadata field "${parsed.key}".`,
            { field: parsed.key, line: absoluteLine }
          )
        );
        continue;
      }

      meta.set(parsed.key, parsed.value);
    }
  }

  if (contentStartIdx !== -1 && contentEndIdx === -1 && !extraContentMarker) {
    errors.push(
      createCbpError(
        'MISSING_END_MARKER',
        `Missing ${CBP_MARKERS.CONTENT_END} marker in file block.`,
        { line: startLineNumber + contentStartIdx }
      )
    );
  }

  const rawPath = meta.get('PATH');
  const rawOperation = meta.get('OPERATION');

  if (rawPath === undefined) {
    errors.push(
      createCbpError('MISSING_FILE_FIELD', 'File entry is missing required PATH field.', {
        field: 'PATH',
        line: startLineNumber,
      })
    );
  }

  if (rawOperation === undefined) {
    errors.push(
      createCbpError(
        'MISSING_FILE_FIELD',
        'File entry is missing required OPERATION field.',
        { field: 'OPERATION', filePath: rawPath, line: startLineNumber }
      )
    );
  } else if (!OPERATION_SET.has(rawOperation)) {
    errors.push(
      createCbpError(
        'INVALID_OPERATION',
        `Unsupported operation "${rawOperation}". Supported operations: ${CBP_OPERATIONS.join(', ')}.`,
        { field: 'OPERATION', filePath: rawPath, line: startLineNumber }
      )
    );
  }

  if (errors.length > 0 || rawPath === undefined || rawOperation === undefined) {
    return { errors };
  }

  const operation = rawOperation as CbpOperation;
  const hasContentBlock = contentStartIdx !== -1 && contentEndIdx !== -1;

  if (operation === 'DELETE') {
    if (hasContentBlock) {
      errors.push(
        createCbpError(
          'UNEXPECTED_CONTENT',
          'DELETE operations must not include a content block.',
          { field: 'OPERATION', filePath: rawPath, line: startLineNumber + contentStartIdx }
        )
      );
      return { errors };
    }
    return {
      file: {
        path: rawPath,
        operation,
        contentBytes: 0,
      },
      errors,
    };
  }

  if (!hasContentBlock) {
    errors.push(
      createCbpError(
        'MISSING_CONTENT',
        `${operation} operation requires a ${CBP_MARKERS.CONTENT_START}...${CBP_MARKERS.CONTENT_END} block.`,
        { filePath: rawPath, line: startLineNumber }
      )
    );
    return { errors };
  }

  const contentLines = lines.slice(contentStartIdx + 1, contentEndIdx);
  const contentText = contentLines.join('\n');
  const contentBytes = getUtf8ByteLength(contentText);

  if (contentBytes > CBP_LIMITS.MAX_FILE_CONTENT_BYTES) {
    errors.push(
      createCbpError(
        'CONTENT_TOO_LARGE',
        `File content (${contentBytes} bytes) exceeds maximum limit of ${CBP_LIMITS.MAX_FILE_CONTENT_BYTES} bytes.`,
        { filePath: rawPath, line: startLineNumber + contentStartIdx }
      )
    );
    return { errors };
  }

  if (operation === 'PATCH') {
    const patchResult = parsePatchContent(
      contentLines,
      startLineNumber + contentStartIdx + 1,
      rawPath
    );
    if (patchResult.errors.length > 0 || !patchResult.patch) {
      return { errors: [...errors, ...patchResult.errors] };
    }
    return {
      file: {
        path: rawPath,
        operation,
        patch: patchResult.patch,
        contentBytes,
      },
      errors,
    };
  }

  if (contentText.length === 0) {
    errors.push(
      createCbpError(
        'MISSING_CONTENT',
        `${operation} operation requires non-empty file content.`,
        { filePath: rawPath, line: startLineNumber + contentStartIdx }
      )
    );
    return { errors };
  }

  return {
    file: {
      path: rawPath,
      operation,
      content: contentText,
      contentBytes,
    },
    errors,
  };
}

export function parseRawCbpPackage(input: string): RawParseOutcome {
  const errors: CbpError[] = [];

  if (typeof input !== 'string' || input.trim().length === 0) {
    return {
      ok: false,
      errors: [createCbpError('EMPTY_PACKAGE', 'Package input is empty.')],
    };
  }

  const totalBytes = getUtf8ByteLength(input);
  if (totalBytes > CBP_LIMITS.MAX_PACKAGE_BYTES) {
    return {
      ok: false,
      errors: [
        createCbpError(
          'PACKAGE_TOO_LARGE',
          `Package size (${totalBytes} bytes) exceeds maximum limit of ${CBP_LIMITS.MAX_PACKAGE_BYTES} bytes.`
        ),
      ],
    };
  }

  if (hasInvalidTextEncoding(input)) {
    return {
      ok: false,
      errors: [
        createCbpError(
          'INVALID_ENCODING',
          'Package contains invalid UTF-8 text or null characters.'
        ),
      ],
    };
  }

  const normalized = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const pkgStartIndices: number[] = [];
  const pkgEndIndices: number[] = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed === CBP_MARKERS.PACKAGE_START) pkgStartIndices.push(idx);
    else if (trimmed === CBP_MARKERS.PACKAGE_END) pkgEndIndices.push(idx);
  });

  if (pkgStartIndices.length === 0) {
    errors.push(
      createCbpError(
        'MISSING_START_MARKER',
        `Missing required start marker "${CBP_MARKERS.PACKAGE_START}". Ordinary text is not processed.`
      )
    );
  } else if (pkgStartIndices.length > 1) {
    errors.push(
      createCbpError(
        'DUPLICATE_MARKER',
        `Found multiple ${CBP_MARKERS.PACKAGE_START} markers. Only one package is allowed per input.`,
        { line: pkgStartIndices[1] + 1 }
      )
    );
  }

  if (pkgEndIndices.length === 0) {
    errors.push(
      createCbpError(
        'MISSING_END_MARKER',
        `Missing required end marker "${CBP_MARKERS.PACKAGE_END}".`
      )
    );
  } else if (pkgEndIndices.length > 1) {
    errors.push(
      createCbpError(
        'DUPLICATE_MARKER',
        `Found multiple ${CBP_MARKERS.PACKAGE_END} markers. Only one package is allowed per input.`,
        { line: pkgEndIndices[1] + 1 }
      )
    );
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const pkgStartIdx = pkgStartIndices[0];
  const pkgEndIdx = pkgEndIndices[0];

  if (pkgStartIdx >= pkgEndIdx) {
    return {
      ok: false,
      errors: [
        createCbpError(
          'MALFORMED_MARKER',
          `${CBP_MARKERS.PACKAGE_START} must appear before ${CBP_MARKERS.PACKAGE_END}.`
        ),
      ],
    };
  }

  const beforeText = lines.slice(0, pkgStartIdx).join('\n').trim();
  const afterText = lines.slice(pkgEndIdx + 1).join('\n').trim();
  if (beforeText.length > 0 || afterText.length > 0) {
    return {
      ok: false,
      errors: [
        createCbpError(
          'UNEXPECTED_OUTSIDE_CONTENT',
          `Unexpected text outside ${CBP_MARKERS.PACKAGE_START} and ${CBP_MARKERS.PACKAGE_END}. Paste only the marked CBP package.`
        ),
      ],
    };
  }

  const innerLines = lines.slice(pkgStartIdx + 1, pkgEndIdx);
  const innerLineOffset = pkgStartIdx + 2; // 1-based line number of innerLines[0]

  const headerMap = new Map<HeaderKey, string>();
  const files: CbpFileEntry[] = [];
  let inFile = false;
  let fileStartOffset = -1;
  let seenFirstFile = false;

  for (let i = 0; i < innerLines.length; i++) {
    const trimmed = innerLines[i].trim();
    const absoluteLine = innerLineOffset + i;

    if (!inFile) {
      if (trimmed === CBP_MARKERS.FILE_START) {
        inFile = true;
        seenFirstFile = true;
        fileStartOffset = i + 1;
        continue;
      }

      if (trimmed === CBP_MARKERS.FILE_END) {
        errors.push(
          createCbpError(
            'MALFORMED_MARKER',
            `Found ${CBP_MARKERS.FILE_END} without a matching ${CBP_MARKERS.FILE_START}.`,
            { line: absoluteLine }
          )
        );
        continue;
      }

      if (
        trimmed === CBP_MARKERS.CONTENT_START ||
        trimmed === CBP_MARKERS.CONTENT_END
      ) {
        errors.push(
          createCbpError(
            'MALFORMED_MARKER',
            `Found ${trimmed} outside a file block.`,
            { line: absoluteLine }
          )
        );
        continue;
      }

      if (trimmed.length === 0) continue;

      if (seenFirstFile) {
        errors.push(
          createCbpError(
            'MALFORMED_HEADER',
            'Header fields must appear before the first file block.',
            { line: absoluteLine }
          )
        );
        continue;
      }

      const parsed = parseKeyValueLine(trimmed);
      if (!parsed) {
        errors.push(
          createCbpError(
            'MALFORMED_HEADER',
            `Malformed header line: "${trimmed}". Expected "KEY: value".`,
            { line: absoluteLine }
          )
        );
        continue;
      }

      if (!HEADER_KEY_SET.has(parsed.key)) {
        errors.push(
          createCbpError(
            'UNKNOWN_HEADER_FIELD',
            `Unknown package header field "${parsed.key}".`,
            { field: parsed.key, line: absoluteLine }
          )
        );
        continue;
      }

      const headerKey = parsed.key as HeaderKey;
      if (headerMap.has(headerKey)) {
        errors.push(
          createCbpError(
            'DUPLICATE_HEADER_FIELD',
            `Duplicate package header field "${headerKey}".`,
            { field: headerKey, line: absoluteLine }
          )
        );
        continue;
      }

      headerMap.set(headerKey, parsed.value);
    } else {
      if (trimmed === CBP_MARKERS.FILE_START) {
        errors.push(
          createCbpError(
            'DUPLICATE_MARKER',
            `Nested or duplicate ${CBP_MARKERS.FILE_START} marker found before ${CBP_MARKERS.FILE_END}.`,
            { line: absoluteLine }
          )
        );
        continue;
      }

      if (trimmed === CBP_MARKERS.FILE_END) {
        const blockLines = innerLines.slice(fileStartOffset, i);
        const blockResult = parseFileBlock(blockLines, innerLineOffset + fileStartOffset);
        if (blockResult.errors.length > 0) {
          errors.push(...blockResult.errors);
        } else if (blockResult.file) {
          files.push(blockResult.file);
        }
        inFile = false;
        fileStartOffset = -1;
      }
    }
  }

  if (inFile) {
    errors.push(
      createCbpError(
        'MISSING_END_MARKER',
        `Missing ${CBP_MARKERS.FILE_END} marker for open file block.`,
        { line: innerLineOffset + fileStartOffset - 1 }
      )
    );
  }

  for (const requiredKey of REQUIRED_HEADER_KEYS) {
    if (!headerMap.has(requiredKey)) {
      errors.push(
        createCbpError(
          'MISSING_HEADER_FIELD',
          `Missing required package header field "${requiredKey}".`,
          { field: requiredKey }
        )
      );
    }
  }

  if (files.length === 0) {
    errors.push(
      createCbpError(
        'NO_FILES',
        `Package must contain at least one file block (${CBP_MARKERS.FILE_START}...${CBP_MARKERS.FILE_END}).`
      )
    );
  } else if (files.length > CBP_LIMITS.MAX_FILES) {
    errors.push(
      createCbpError(
        'TOO_MANY_FILES',
        `Package contains ${files.length} files, exceeding the maximum limit of ${CBP_LIMITS.MAX_FILES}.`
      )
    );
  }

  const publishRaw = headerMap.get('PUBLISH');
  let publish: boolean | undefined;
  if (publishRaw === 'true') {
    publish = true;
  } else if (publishRaw === 'false') {
    publish = false;
  } else if (publishRaw !== undefined) {
    errors.push(
      createCbpError(
        'INVALID_PUBLISH',
        `Invalid PUBLISH value "${publishRaw}". Must be exactly "true" or "false".`,
        { field: 'PUBLISH' }
      )
    );
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    raw: {
      protocol: headerMap.get('PROTOCOL'),
      protocolVersion: headerMap.get('PROTOCOL_VERSION'),
      bundleId: headerMap.get('BUNDLE_ID'),
      projectId: headerMap.get('PROJECT_ID'),
      projectName: headerMap.get('PROJECT_NAME'),
      repository: headerMap.get('REPOSITORY'),
      branch: headerMap.get('BRANCH'),
      publishRaw,
      publish,
      files,
      totalBytes,
    },
    errors: [],
  };
}
