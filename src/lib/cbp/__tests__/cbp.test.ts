import { describe, expect, it } from 'vitest';
import {
  CBP_LIMITS,
  CBP_MARKERS,
  parseAndValidateCbpPackage,
} from '../index';

function buildHeader(overrides: Partial<Record<string, string>> = {}): string {
  const fields: Record<string, string> = {
    PROTOCOL: 'CBP',
    PROTOCOL_VERSION: '1.0',
    BUNDLE_ID: 'bundle-2026-001',
    PROJECT_ID: 'demo-project',
    PROJECT_NAME: 'Example Project',
    REPOSITORY: 'octocat/example-repo',
    BRANCH: 'bridge-sync',
    PUBLISH: 'false',
    ...overrides,
  };

  return Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
}

function buildFile(
  path: string,
  operation: string,
  content?: string
): string {
  const lines = [
    CBP_MARKERS.FILE_START,
    `PATH: ${path}`,
    `OPERATION: ${operation}`,
  ];
  if (content !== undefined) {
    lines.push(CBP_MARKERS.CONTENT_START);
    lines.push(content);
    lines.push(CBP_MARKERS.CONTENT_END);
  }
  lines.push(CBP_MARKERS.FILE_END);
  return lines.join('\n');
}

function buildPackage(
  files: string[],
  headerOverrides: Partial<Record<string, string>> = {}
): string {
  return [
    CBP_MARKERS.PACKAGE_START,
    buildHeader(headerOverrides),
    '',
    files.join('\n\n'),
    CBP_MARKERS.PACKAGE_END,
  ].join('\n');
}

function buildPatchBody(matchText: string, replaceText: string): string {
  return [
    CBP_MARKERS.MATCH_START,
    matchText,
    CBP_MARKERS.MATCH_END,
    CBP_MARKERS.REPLACE_START,
    replaceText,
    CBP_MARKERS.REPLACE_END,
  ].join('\n');
}

describe('CBP v1.0 parser and validator', () => {
  it('1. parses a valid single-file package', () => {
    const pkg = buildPackage([
      buildFile('index.html', 'CREATE', '<!doctype html>\n<html><body>Hello</body></html>'),
    ]);

    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.package.protocol).toBe('CBP');
      expect(result.package.protocolVersion).toBe('1.0');
      expect(result.package.bundleId).toBe('bundle-2026-001');
      expect(result.package.projectId).toBe('demo-project');
      expect(result.package.projectName).toBe('Example Project');
      expect(result.package.repository).toBe('octocat/example-repo');
      expect(result.package.branch).toBe('bridge-sync');
      expect(result.package.publish).toBe(false);
      expect(result.package.files).toHaveLength(1);
      expect(result.package.files[0].path).toBe('index.html');
      expect(result.package.files[0].operation).toBe('CREATE');
    }
  });

  it('2. parses a valid multiple-file package', () => {
    const pkg = buildPackage([
      buildFile('index.html', 'CREATE', '<h1>Hello</h1>'),
      buildFile('src/app.ts', 'REPLACE', 'export const ready = true;'),
      buildFile('docs/notes.md', 'APPEND', '\nAdded note.'),
    ]);

    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.package.files).toHaveLength(3);
      expect(result.package.files.map((f) => f.path)).toEqual([
        'index.html',
        'src/app.ts',
        'docs/notes.md',
      ]);
    }
  });

  it('3. supports every required operation (CREATE, REPLACE, PATCH, APPEND, DELETE)', () => {
    const pkg = buildPackage([
      buildFile('a.txt', 'CREATE', 'new file'),
      buildFile('b.txt', 'REPLACE', 'replaced file'),
      buildFile('c.txt', 'PATCH', buildPatchBody('old line', 'new line')),
      buildFile('d.txt', 'APPEND', 'appended line'),
      buildFile('e.txt', 'DELETE'),
    ]);

    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.package.files.map((f) => f.operation)).toEqual([
        'CREATE',
        'REPLACE',
        'PATCH',
        'APPEND',
        'DELETE',
      ]);
      expect(result.package.files[2].patch).toEqual({
        match: 'old line',
        replace: 'new line',
      });
      expect(result.package.files[4].content).toBeUndefined();
    }
  });

  it('4. rejects an invalid or missing start marker', () => {
    const invalid = `<<<WRONG_START>>>\n${buildHeader()}\n${buildFile('index.html', 'CREATE', 'hi')}\n${CBP_MARKERS.PACKAGE_END}`;
    const result = parseAndValidateCbpPackage(invalid);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'MISSING_START_MARKER')).toBe(true);
    }
  });

  it('5. rejects a missing end marker', () => {
    const missingEnd = `${CBP_MARKERS.PACKAGE_START}\n${buildHeader()}\n${buildFile('index.html', 'CREATE', 'hi')}`;
    const result = parseAndValidateCbpPackage(missingEnd);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'MISSING_END_MARKER')).toBe(true);
    }
  });

  it('6. rejects a missing required header field', () => {
    const headerWithoutRepo = [
      'PROTOCOL: CBP',
      'PROTOCOL_VERSION: 1.0',
      'BUNDLE_ID: bundle-001',
      'PROJECT_ID: proj-1',
      'PROJECT_NAME: Demo',
      'BRANCH: main',
      'PUBLISH: false',
    ].join('\n');

    const pkg = `${CBP_MARKERS.PACKAGE_START}\n${headerWithoutRepo}\n${buildFile('index.html', 'CREATE', 'hi')}\n${CBP_MARKERS.PACKAGE_END}`;
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.errors.some(
          (e) => e.code === 'MISSING_HEADER_FIELD' && e.field === 'REPOSITORY'
        )
      ).toBe(true);
    }
  });

  it('7. rejects an unsupported protocol version', () => {
    const pkg = buildPackage([buildFile('index.html', 'CREATE', 'hi')], {
      PROTOCOL_VERSION: '2.0',
    });
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'UNSUPPORTED_PROTOCOL_VERSION')).toBe(true);
    }
  });

  it('8. rejects an invalid repository format', () => {
    const pkg = buildPackage([buildFile('index.html', 'CREATE', 'hi')], {
      REPOSITORY: 'not-a-valid-repo',
    });
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'INVALID_REPOSITORY')).toBe(true);
    }
  });

  it('9. rejects an invalid branch name', () => {
    const pkg = buildPackage([buildFile('index.html', 'CREATE', 'hi')], {
      BRANCH: 'feature..bad',
    });
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'INVALID_BRANCH')).toBe(true);
    }
  });

  it('10. rejects duplicate file paths in the same package', () => {
    const pkg = buildPackage([
      buildFile('src/index.ts', 'CREATE', 'export const a = 1;'),
      buildFile('src/index.ts', 'REPLACE', 'export const a = 2;'),
    ]);
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'DUPLICATE_PATH')).toBe(true);
    }
  });

  it('11. rejects invalid file paths (absolute paths, backslashes, trailing slash)', () => {
    const absolutePkg = buildPackage([buildFile('/etc/passwd', 'CREATE', 'x')]);
    expect(parseAndValidateCbpPackage(absolutePkg).ok).toBe(false);

    const backslashPkg = buildPackage([buildFile('src\\app.ts', 'CREATE', 'x')]);
    expect(parseAndValidateCbpPackage(backslashPkg).ok).toBe(false);

    const dirPkg = buildPackage([buildFile('src/', 'CREATE', 'x')]);
    expect(parseAndValidateCbpPackage(dirPkg).ok).toBe(false);
  });

  it('12. rejects parent-directory traversal ("..")', () => {
    const pkg = buildPackage([buildFile('../secret.txt', 'CREATE', 'x')]);
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'UNSAFE_PATH')).toBe(true);
    }
  });

  it('13. rejects secret files, private keys, .git internals, node_modules, build dirs, and .github/workflows', () => {
    const forbiddenPaths = [
      '.env',
      '.env.local',
      'certs/server.pem',
      'keys/id_rsa',
      '.git/config',
      'node_modules/pkg/index.js',
      'dist/bundle.js',
      '.github/workflows/deploy.yml',
    ];

    for (const badPath of forbiddenPaths) {
      const pkg = buildPackage([buildFile(badPath, 'CREATE', 'data')]);
      const result = parseAndValidateCbpPackage(pkg);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.some((e) => e.code === 'UNSAFE_PATH')).toBe(true);
      }
    }
  });

  it('14. rejects missing content for non-DELETE operations', () => {
    const pkg = buildPackage([buildFile('src/new.ts', 'CREATE')]);
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'MISSING_CONTENT')).toBe(true);
    }
  });

  it('15. rejects DELETE operations that include a content block', () => {
    const pkg = buildPackage([buildFile('old.txt', 'DELETE', 'should not exist')]);
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'UNEXPECTED_CONTENT')).toBe(true);
    }
  });

  it('16. rejects oversized packages', () => {
    const largeContent = 'a'.repeat(CBP_LIMITS.MAX_PACKAGE_BYTES + 100);
    const pkg = buildPackage([buildFile('big.txt', 'CREATE', largeContent)]);
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'PACKAGE_TOO_LARGE')).toBe(true);
    }
  });

  it('17. rejects packages exceeding maximum file count', () => {
    const files = Array.from({ length: CBP_LIMITS.MAX_FILES + 1 }, (_, i) =>
      buildFile(`src/file-${i}.ts`, 'CREATE', `export const v = ${i};`)
    );
    const pkg = buildPackage(files);
    const result = parseAndValidateCbpPackage(pkg);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'TOO_MANY_FILES')).toBe(true);
    }
  });

  it('18. rejects duplicate or malformed markers', () => {
    const duplicateStart = [
      CBP_MARKERS.PACKAGE_START,
      CBP_MARKERS.PACKAGE_START,
      buildHeader(),
      buildFile('a.txt', 'CREATE', 'hi'),
      CBP_MARKERS.PACKAGE_END,
    ].join('\n');

    const result = parseAndValidateCbpPackage(duplicateStart);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'DUPLICATE_MARKER')).toBe(true);
    }

    const nestedFileStart = [
      CBP_MARKERS.PACKAGE_START,
      buildHeader(),
      CBP_MARKERS.FILE_START,
      CBP_MARKERS.FILE_START,
      'PATH: a.txt',
      'OPERATION: DELETE',
      CBP_MARKERS.FILE_END,
      CBP_MARKERS.PACKAGE_END,
    ].join('\n');

    const nestedResult = parseAndValidateCbpPackage(nestedFileStart);
    expect(nestedResult.ok).toBe(false);
    if (!nestedResult.ok) {
      expect(nestedResult.errors.some((e) => e.code === 'DUPLICATE_MARKER')).toBe(true);
    }
  });

  it('19. rejects an empty package input', () => {
    const result = parseAndValidateCbpPackage('   \n\t  ');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'EMPTY_PACKAGE')).toBe(true);
    }
  });

  it('20. validates PUBLISH strictly as boolean "true" or "false"', () => {
    const validTrue = buildPackage([buildFile('a.txt', 'CREATE', 'ok')], {
      PUBLISH: 'true',
    });
    const okResult = parseAndValidateCbpPackage(validTrue);
    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.package.publish).toBe(true);
    }

    const invalidPublish = buildPackage([buildFile('a.txt', 'CREATE', 'ok')], {
      PUBLISH: 'yes',
    });
    const badResult = parseAndValidateCbpPackage(invalidPublish);
    expect(badResult.ok).toBe(false);
    if (!badResult.ok) {
      expect(badResult.errors.some((e) => e.code === 'INVALID_PUBLISH')).toBe(true);
    }
  });
});
