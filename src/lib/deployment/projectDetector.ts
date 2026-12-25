import type { DetectedProject, LockfileType } from './types';

const UNSAFE_COMMAND_PATTERNS: ReadonlyArray<RegExp> = [
  /[;&|`$]/,
  /\brm\s+-rf\s+\//i,
  /\bcurl\b|\bwget\b/i,
  /\bsudo\b/i,
];

export function validateBuildCommand(command: string | null): boolean {
  if (command === null) return true;
  const trimmed = command.trim();
  if (trimmed.length === 0 || trimmed.length > 120) return false;
  return !UNSAFE_COMMAND_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function detectLockfile(fileSet: Set<string>): LockfileType {
  if (fileSet.has('package-lock.json')) return 'package-lock.json';
  if (fileSet.has('pnpm-lock.yaml')) return 'pnpm-lock.yaml';
  if (fileSet.has('yarn.lock')) return 'yarn.lock';
  if (fileSet.has('bun.lockb')) return 'bun.lockb';
  return 'none';
}

function extractEnvVarNames(packageJsonRaw: string): string[] {
  const matches = packageJsonRaw.match(/\bVITE_[A-Z0-9_]+\b/g) ?? [];
  return Array.from(new Set(matches));
}

/**
 * Detects supported static frontend project types from repository file paths and optional package.json content.
 * Does not assume every repository is a website and never executes code.
 */
export function detectProjectFromFiles(
  filePaths: ReadonlyArray<string>,
  packageJsonRaw?: string
): DetectedProject {
  const normalizedPaths = filePaths.map((p) => p.replace(/^\/+/, '').toLowerCase());
  const fileSet = new Set(normalizedPaths);
  const lockfile = detectLockfile(fileSet);
  const hasIndexHtml = fileSet.has('index.html');
  const hasPackageJson = fileSet.has('package.json') || packageJsonRaw !== undefined;

  if (hasPackageJson && packageJsonRaw) {
    let parsed: {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    try {
      parsed = JSON.parse(packageJsonRaw) as typeof parsed;
    } catch {
      return {
        supported: false,
        category: 'unsupported',
        framework: 'Unknown',
        packageJsonFound: true,
        lockfile,
        buildCommand: null,
        testCommand: null,
        outputDir: null,
        requiredEnvVars: [],
        reason: 'package.json could not be parsed as valid JSON.',
      };
    }

    const deps = {
      ...(parsed.dependencies ?? {}),
      ...(parsed.devDependencies ?? {}),
    };
    const scripts = parsed.scripts ?? {};
    const hasVite = 'vite' in deps;
    const hasReact = 'react' in deps;
    const hasBuildScript = typeof scripts.build === 'string' && scripts.build.trim().length > 0;
    const hasTestScript = typeof scripts.test === 'string' && scripts.test.trim().length > 0;
    const requiredEnvVars = extractEnvVarNames(packageJsonRaw);

    if (hasVite && hasBuildScript) {
      return {
        supported: true,
        category: hasReact ? 'react-vite' : 'vite-static',
        framework: hasReact ? 'React (Vite)' : 'Vite',
        packageJsonFound: true,
        lockfile,
        buildCommand: 'npm run build',
        testCommand: hasTestScript ? 'npm test' : null,
        outputDir: 'dist',
        requiredEnvVars,
        reason: hasReact
          ? 'Detected React + Vite static frontend project.'
          : 'Detected Vite static frontend project.',
      };
    }

    if (!hasIndexHtml) {
      return {
        supported: false,
        category: 'unsupported',
        framework: 'Node / Unknown',
        packageJsonFound: true,
        lockfile,
        buildCommand: hasBuildScript ? 'npm run build' : null,
        testCommand: hasTestScript ? 'npm test' : null,
        outputDir: null,
        requiredEnvVars,
        reason:
          'Unsupported project type: no Vite static build configuration or root index.html was detected.',
      };
    }
  }

  if (hasPackageJson && !packageJsonRaw) {
    return {
      supported: false,
      category: 'unsupported',
      framework: 'Unknown',
      packageJsonFound: true,
      lockfile,
      buildCommand: null,
      testCommand: null,
      outputDir: null,
      requiredEnvVars: [],
      reason: 'package.json exists but its contents were not provided for safe detection.',
    };
  }

  if (hasIndexHtml) {
    return {
      supported: true,
      category: 'static-html',
      framework: 'Static HTML/CSS/JS',
      packageJsonFound: false,
      lockfile,
      buildCommand: null,
      testCommand: null,
      outputDir: '.',
      requiredEnvVars: [],
      reason: 'Detected static HTML/CSS/JavaScript website.',
    };
  }

  return {
    supported: false,
    category: 'unsupported',
    framework: 'Unknown',
    packageJsonFound: false,
    lockfile,
    buildCommand: null,
    testCommand: null,
    outputDir: null,
    requiredEnvVars: [],
    reason: 'No supported static website files (index.html or Vite package.json) were detected.',
  };
}
