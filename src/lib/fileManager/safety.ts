import { normalizePathKey, validateFilePath } from '../cbp';
import type { FileOperationConflict, WorkspaceFileSnapshot } from './types';

export const DEFAULT_PROTECTED_CONFIG_PATHS: ReadonlyArray<string> = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'vite.config.ts',
  'vitest.config.ts',
  '.gitignore',
  '.gitmodules',
  '.npmrc',
  '.env',
  '.env.example',
];

function isSubpath(candidateNormalized: string, rootNormalized: string): boolean {
  const cleanRoot = rootNormalized.replace(/\/+$/, '');
  if (cleanRoot.length === 0) return false;
  return (
    candidateNormalized === cleanRoot ||
    candidateNormalized.startsWith(`${cleanRoot}/`)
  );
}

function resolveSimpleRelative(baseRoot: string, relativePath: string): string {
  const stack = baseRoot.replace(/\\/g, '/').split('/').filter(Boolean);
  const parts = relativePath.replace(/\\/g, '/').split('/');
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  const prefix = baseRoot.startsWith('/') ? '/' : '';
  return `${prefix}${stack.join('/')}`;
}

export function isProtectedConfigPath(
  path: string,
  extraProtectedPaths: ReadonlyArray<string> = []
): boolean {
  const key = normalizePathKey(path);
  for (const protectedPath of DEFAULT_PROTECTED_CONFIG_PATHS) {
    if (normalizePathKey(protectedPath) === key) {
      return true;
    }
  }
  for (const protectedPath of extraProtectedPaths) {
    if (normalizePathKey(protectedPath) === key) {
      return true;
    }
  }
  return false;
}

export function validateWorkspaceSafety(
  path: string,
  workspaceRoot: string,
  snapshot: WorkspaceFileSnapshot | undefined,
  extraProtectedPaths: ReadonlyArray<string> = []
): FileOperationConflict | null {
  const pathError = validateFilePath(path);
  if (pathError) {
    return {
      code: 'UNSAFE_PATH',
      message: pathError.message,
    };
  }

  // Verify the resolved path stays inside the configured workspace root
  const normalizedRoot = workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const resolved = resolveSimpleRelative(normalizedRoot, path);
  if (!isSubpath(resolved, normalizedRoot)) {
    return {
      code: 'WORKSPACE_ESCAPE',
      message: `Path "${path}" escapes the configured project workspace.`,
    };
  }

  // Block symbolic-link targets and escapes
  if (snapshot?.isSymlink) {
    return {
      code: 'SYMLINK_ESCAPE',
      message: `Path "${path}" targets a symbolic link and cannot be modified safely.`,
    };
  }

  if (snapshot?.symlinkTarget) {
    const resolvedTarget = snapshot.symlinkTarget.startsWith('/')
      ? snapshot.symlinkTarget.replace(/\\/g, '/')
      : resolveSimpleRelative(normalizedRoot, snapshot.symlinkTarget);
    if (!isSubpath(resolvedTarget, normalizedRoot)) {
      return {
        code: 'SYMLINK_ESCAPE',
        message: `Symbolic link target for "${path}" escapes the project workspace.`,
      };
    }
  }

  // Block accidental modification of protected configuration files
  if (snapshot?.isProtected || isProtectedConfigPath(path, extraProtectedPaths)) {
    return {
      code: 'PROTECTED_FILE',
      message: `Path "${path}" is a protected configuration file and cannot be modified automatically.`,
    };
  }

  return null;
}
