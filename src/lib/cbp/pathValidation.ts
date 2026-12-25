import { createCbpError } from './errors';
import { CBP_LIMITS } from './types';
import type { CbpError } from './types';

const FORBIDDEN_EXACT_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-ssr',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.output',
  '.cache',
  'coverage',
  '.vitest',
  '.turbo',
]);

const SECRET_FILE_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /^\.env(\..+)?$/i, reason: 'environment secret files (.env*) are forbidden' },
  { pattern: /\.pem$/i, reason: 'private key or certificate files (.pem) are forbidden' },
  { pattern: /\.key$/i, reason: 'private key files (.key) are forbidden' },
  { pattern: /\.p12$/i, reason: 'key store files (.p12) are forbidden' },
  { pattern: /\.pfx$/i, reason: 'key store files (.pfx) are forbidden' },
  { pattern: /\.kdbx$/i, reason: 'password database files (.kdbx) are forbidden' },
  { pattern: /^id_(rsa|dsa|ecdsa|ed25519)(\..+)?$/i, reason: 'SSH private key files are forbidden' },
  { pattern: /^credentials(\..+)?$/i, reason: 'credentials files are forbidden' },
  { pattern: /^secrets(\..+)?$/i, reason: 'secret files are forbidden' },
  { pattern: /^\.npmrc$/i, reason: 'registry authentication files (.npmrc) are forbidden' },
  { pattern: /^\.pypirc$/i, reason: 'registry authentication files (.pypirc) are forbidden' },
  { pattern: /^\.netrc$/i, reason: 'network authentication files (.netrc) are forbidden' },
];

const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9._\-+@()[\]]+$/;

export function validateFilePath(rawPath: string): CbpError | null {
  if (rawPath.length === 0 || rawPath.trim().length === 0) {
    return createCbpError('INVALID_PATH', 'File path must not be empty.', {
      field: 'PATH',
    });
  }

  if (rawPath !== rawPath.trim()) {
    return createCbpError(
      'INVALID_PATH',
      'File path must not have leading or trailing whitespace.',
      { field: 'PATH', filePath: rawPath }
    );
  }

  if (rawPath.length > CBP_LIMITS.MAX_PATH_LENGTH) {
    return createCbpError(
      'INVALID_PATH',
      `File path exceeds maximum length of ${CBP_LIMITS.MAX_PATH_LENGTH} characters.`,
      { field: 'PATH', filePath: rawPath }
    );
  }

  if (/[\x00-\x1f\x7f]/.test(rawPath)) {
    return createCbpError(
      'INVALID_PATH',
      'File path contains invalid control characters.',
      { field: 'PATH', filePath: rawPath }
    );
  }

  if (rawPath.includes('\\')) {
    return createCbpError(
      'UNSAFE_PATH',
      'File path must use forward slashes (/) only; backslashes are rejected.',
      { field: 'PATH', filePath: rawPath }
    );
  }

  if (rawPath.startsWith('/') || /^[A-Za-z]:/.test(rawPath) || rawPath.startsWith('~')) {
    return createCbpError(
      'UNSAFE_PATH',
      'Absolute or home-relative file paths are not allowed.',
      { field: 'PATH', filePath: rawPath }
    );
  }

  if (rawPath.endsWith('/')) {
    return createCbpError(
      'INVALID_PATH',
      'File path must target a file, not a directory.',
      { field: 'PATH', filePath: rawPath }
    );
  }

  if (rawPath.includes('//')) {
    return createCbpError(
      'INVALID_PATH',
      'File path must not contain empty segments (//).',
      { field: 'PATH', filePath: rawPath }
    );
  }

  const segments = rawPath.split('/');
  for (const segment of segments) {
    if (segment === '..') {
      return createCbpError(
        'UNSAFE_PATH',
        'Parent-directory traversal ("..") is not allowed in file paths.',
        { field: 'PATH', filePath: rawPath }
      );
    }
    if (segment === '.') {
      return createCbpError(
        'INVALID_PATH',
        'Current-directory segment (".") is not allowed in file paths.',
        { field: 'PATH', filePath: rawPath }
      );
    }
    if (!SAFE_SEGMENT_PATTERN.test(segment)) {
      return createCbpError(
        'INVALID_PATH',
        `File path segment "${segment}" contains disallowed characters.`,
        { field: 'PATH', filePath: rawPath }
      );
    }
  }

  const lowerSegments = segments.map((s) => s.toLowerCase());
  const baseName = lowerSegments[lowerSegments.length - 1];

  // Block .github/workflows/*
  if (lowerSegments.length >= 2 && lowerSegments[0] === '.github' && lowerSegments[1] === 'workflows') {
    return createCbpError(
      'UNSAFE_PATH',
      'Modifying files under .github/workflows is forbidden.',
      { field: 'PATH', filePath: rawPath }
    );
  }

  // Block forbidden directories anywhere in the path
  for (let i = 0; i < lowerSegments.length; i++) {
    const seg = lowerSegments[i];
    if (seg === '.git') {
      return createCbpError(
        'UNSAFE_PATH',
        'Modifying .git internals is forbidden.',
        { field: 'PATH', filePath: rawPath }
      );
    }
    if (seg === 'node_modules') {
      return createCbpError(
        'UNSAFE_PATH',
        'Modifying node_modules is forbidden.',
        { field: 'PATH', filePath: rawPath }
      );
    }
    if (i < lowerSegments.length - 1 && FORBIDDEN_EXACT_DIRS.has(seg)) {
      return createCbpError(
        'UNSAFE_PATH',
        `Modifying build or cache directory "${segments[i]}" is forbidden.`,
        { field: 'PATH', filePath: rawPath }
      );
    }
    if (i === lowerSegments.length - 1 && FORBIDDEN_EXACT_DIRS.has(seg)) {
      return createCbpError(
        'UNSAFE_PATH',
        `Targeting reserved directory name "${segments[i]}" is forbidden.`,
        { field: 'PATH', filePath: rawPath }
      );
    }
  }

  // Block secret & private key files
  for (const rule of SECRET_FILE_PATTERNS) {
    if (rule.pattern.test(baseName)) {
      return createCbpError(
        'UNSAFE_PATH',
        `Path rejected: ${rule.reason}.`,
        { field: 'PATH', filePath: rawPath }
      );
    }
  }

  return null;
}

export function normalizePathKey(path: string): string {
  return path.trim().toLowerCase();
}
