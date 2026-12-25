import { describe, expect, it } from 'vitest';
import type { CbpPackage } from '../../cbp';
import {
  approveChangePlan,
  cancelChangePlan,
  computeSha256Hex,
  createInMemoryWorkspace,
  prepareChangePlan,
} from '../index';

function makePackage(
  files: CbpPackage['files'],
  overrides: Partial<CbpPackage> = {}
): CbpPackage {
  return {
    protocol: 'CBP',
    protocolVersion: '1.0',
    bundleId: 'bundle-phase3-001',
    projectId: 'demo-project',
    projectName: 'Demo Project',
    repository: 'octocat/demo-repo',
    branch: 'bridge-sync',
    publish: false,
    files,
    totalBytes: 128,
    ...overrides,
  };
}

describe('Project File Manager and Safe File Operations', () => {
  it('1. prepares CREATE for a new file with SHA-256 hash', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const content = '<h1>Hello</h1>';
    const pkg = makePackage([
      { path: 'index.html', operation: 'CREATE', content, contentBytes: content.length },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.canApprove).toBe(true);
    expect(plan.applied).toBe(false);
    expect(plan.operations[0].status).toBe('READY');
    expect(plan.operations[0].exists).toBe(false);
    expect(plan.operations[0].previousHash).toBeNull();
    expect(plan.operations[0].newHash).toBe(await computeSha256Hex(content));
    expect(plan.operations[0].preparedContent).toBe(content);
  });

  it('2. rejects CREATE when target file already exists', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'index.html': '<p>Existing</p>',
    });
    const pkg = makePackage([
      { path: 'index.html', operation: 'CREATE', content: '<p>New</p>', contentBytes: 10 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasConflicts).toBe(true);
    expect(plan.canApprove).toBe(false);
    expect(plan.operations[0].status).toBe('CONFLICT');
    expect(plan.operations[0].conflict?.code).toBe('FILE_ALREADY_EXISTS');
  });

  it('3. prepares REPLACE for an existing file with previous and new hashes', async () => {
    const oldContent = 'export const v = 1;';
    const newContent = 'export const v = 2;';
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/version.ts': oldContent,
    });
    const pkg = makePackage([
      { path: 'src/version.ts', operation: 'REPLACE', content: newContent, contentBytes: newContent.length },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.canApprove).toBe(true);
    expect(plan.operations[0].exists).toBe(true);
    expect(plan.operations[0].previousHash).toBe(await computeSha256Hex(oldContent));
    expect(plan.operations[0].newHash).toBe(await computeSha256Hex(newContent));
    expect(plan.operations[0].preparedContent).toBe(newContent);
  });

  it('4. prepares APPEND when explicitly requested', async () => {
    const initial = 'Line 1\n';
    const addition = 'Line 2\n';
    const workspace = createInMemoryWorkspace('demo-project', {
      'notes.txt': initial,
    });
    const pkg = makePackage([
      { path: 'notes.txt', operation: 'APPEND', content: addition, contentBytes: addition.length },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.canApprove).toBe(true);
    expect(plan.operations[0].preparedContent).toBe('Line 1\nLine 2\n');
    expect(plan.operations[0].newHash).toBe(await computeSha256Hex('Line 1\nLine 2\n'));
  });

  it('5. prepares PATCH with a unique matching target', async () => {
    const initial = 'const a = 1;\nconst target = "old";\nconst b = 2;\n';
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/app.ts': initial,
    });
    const pkg = makePackage([
      {
        path: 'src/app.ts',
        operation: 'PATCH',
        patch: { match: 'const target = "old";', replace: 'const target = "new";' },
        contentBytes: 50,
      },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.canApprove).toBe(true);
    expect(plan.operations[0].status).toBe('READY');
    expect(plan.operations[0].preparedContent).toBe(
      'const a = 1;\nconst target = "new";\nconst b = 2;\n'
    );
  });

  it('6. reports conflict for PATCH with a missing target', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/app.ts': 'export const ok = true;',
    });
    const pkg = makePackage([
      {
        path: 'src/app.ts',
        operation: 'PATCH',
        patch: { match: 'does not exist', replace: 'updated' },
        contentBytes: 30,
      },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasConflicts).toBe(true);
    expect(plan.canApprove).toBe(false);
    expect(plan.operations[0].conflict?.code).toBe('PATCH_TARGET_NOT_FOUND');
  });

  it('7. reports conflict for PATCH with an ambiguous (duplicate) target', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/app.ts': 'const x = 1;\nconst x = 1;\n',
    });
    const pkg = makePackage([
      {
        path: 'src/app.ts',
        operation: 'PATCH',
        patch: { match: 'const x = 1;', replace: 'const x = 2;' },
        contentBytes: 30,
      },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasConflicts).toBe(true);
    expect(plan.canApprove).toBe(false);
    expect(plan.operations[0].conflict?.code).toBe('PATCH_TARGET_AMBIGUOUS');
  });

  it('8. prepares DELETE for an existing file with a warning', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'old.txt': 'obsolete',
    });
    const pkg = makePackage([
      { path: 'old.txt', operation: 'DELETE', contentBytes: 0 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.canApprove).toBe(true);
    expect(plan.operations[0].status).toBe('READY');
    expect(plan.operations[0].newHash).toBeNull();
    expect(plan.operations[0].warnings.length).toBeGreaterThan(0);
  });

  it('9. rejects DELETE for a missing file', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePackage([
      { path: 'missing.txt', operation: 'DELETE', contentBytes: 0 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasConflicts).toBe(true);
    expect(plan.canApprove).toBe(false);
    expect(plan.operations[0].conflict?.code).toBe('FILE_NOT_FOUND');
  });

  it('10. rejects invalid paths and directory traversal', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePackage([
      { path: '/abs/file.ts', operation: 'CREATE', content: 'x', contentBytes: 1 },
      { path: '../escape.ts', operation: 'CREATE', content: 'x', contentBytes: 1 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasErrors).toBe(true);
    expect(plan.canApprove).toBe(false);
    expect(plan.operations[0].conflict?.code).toBe('UNSAFE_PATH');
    expect(plan.operations[1].conflict?.code).toBe('UNSAFE_PATH');
  });

  it('11. rejects symbolic-link targets and escapes', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'src/link.ts': {
        path: 'src/link.ts',
        content: 'target',
        isSymlink: true,
        symlinkTarget: '../../etc/passwd',
      },
    });
    const pkg = makePackage([
      { path: 'src/link.ts', operation: 'REPLACE', content: 'new', contentBytes: 3 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasErrors).toBe(true);
    expect(plan.operations[0].conflict?.code).toBe('SYMLINK_ESCAPE');
  });

  it('12. rejects modification of protected configuration files', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'vite.config.ts': 'export default {};',
    });
    const pkg = makePackage([
      { path: 'vite.config.ts', operation: 'REPLACE', content: 'bad', contentBytes: 3 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasErrors).toBe(true);
    expect(plan.operations[0].conflict?.code).toBe('PROTECTED_FILE');
  });

  it('13. rejects duplicate operations on the same path', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePackage([
      { path: 'src/dup.ts', operation: 'CREATE', content: 'a', contentBytes: 1 },
      { path: 'src/dup.ts', operation: 'REPLACE', content: 'b', contentBytes: 1 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.hasErrors).toBe(true);
    expect(plan.operations[1].conflict?.code).toBe('DUPLICATE_OPERATION');
  });

  it('14. computes consistent SHA-256 hex digests', async () => {
    const hash = await computeSha256Hex('hello world');
    expect(hash).toBe(
      'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9'
    );
  });

  it('15. supports preview, approval, and cancellation lifecycle', async () => {
    const workspace = createInMemoryWorkspace('demo-project');
    const pkg = makePackage([
      { path: 'src/new.ts', operation: 'CREATE', content: 'export const x = 1;', contentBytes: 19 },
    ]);

    const prepared = await prepareChangePlan(pkg, workspace);
    expect(prepared.lifecycleState).toBe('PREPARED');
    expect(prepared.applied).toBe(false);

    const approved = approveChangePlan(prepared);
    expect(approved.lifecycleState).toBe('APPROVED');
    expect(approved.approvedAt).toBeDefined();
    expect(approved.applied).toBe(false);

    const cancelled = cancelChangePlan(approved);
    expect(cancelled.lifecycleState).toBe('CANCELLED');
    expect(cancelled.canApprove).toBe(false);
    expect(() => approveChangePlan(cancelled)).toThrow();
  });

  it('16. prevents approving a change plan that has conflicts', async () => {
    const workspace = createInMemoryWorkspace('demo-project', {
      'exists.txt': 'hello',
    });
    const pkg = makePackage([
      { path: 'exists.txt', operation: 'CREATE', content: 'world', contentBytes: 5 },
    ]);

    const plan = await prepareChangePlan(pkg, workspace);
    expect(plan.canApprove).toBe(false);
    expect(() => approveChangePlan(plan)).toThrow();
  });
});
