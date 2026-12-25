import { describe, expect, it, vi } from 'vitest';
import {
  appendActivityEntry,
  createActivityEntry,
} from '../activity';
import { CBP_MARKERS, parseAndValidateCbpPackage } from '../cbp';
import { readClipboardText } from '../clipboard';
import {
  classifyGitHubError,
  getErrorRecoveryGuidance,
} from '../errorGuidance';
import {
  approveChangePlan,
  cancelChangePlan,
  createInMemoryWorkspace,
  prepareChangePlan,
} from '../fileManager';
import {
  applyApprovedChangePlanToGitHub,
  DEFAULT_SYNC_BRANCH,
} from '../github';
import type { GitHubApiAdapter, GitHubRepository } from '../github';

const SAMPLE_REPO: GitHubRepository = {
  id: 101,
  owner: 'octocat',
  name: 'bridge-app',
  fullName: 'octocat/bridge-app',
  defaultBranch: 'main',
  private: true,
  permissions: { pull: true, push: true },
};

function makeRawPackage(options: { publish?: string; branch?: string } = {}): string {
  return [
    CBP_MARKERS.PACKAGE_START,
    'PROTOCOL: CBP',
    'PROTOCOL_VERSION: 1.0',
    'BUNDLE_ID: wf-bundle-001',
    'PROJECT_ID: wf-project',
    'PROJECT_NAME: Workflow Demo',
    'REPOSITORY: octocat/bridge-app',
    `BRANCH: ${options.branch ?? DEFAULT_SYNC_BRANCH}`,
    `PUBLISH: ${options.publish ?? 'true'}`,
    '',
    CBP_MARKERS.FILE_START,
    'PATH: index.html',
    'OPERATION: CREATE',
    CBP_MARKERS.CONTENT_START,
    '<h1>Workflow Ready</h1>',
    CBP_MARKERS.CONTENT_END,
    CBP_MARKERS.FILE_END,
    CBP_MARKERS.PACKAGE_END,
  ].join('\n');
}

describe('Phase 5 Complete Dashboard & Clipboard Workflow', () => {
  it('reads clipboard text when user triggers paste and permission is granted', async () => {
    const readText = vi.fn().mockResolvedValue(makeRawPackage());
    vi.stubGlobal('navigator', { clipboard: { readText } });

    const res = await readClipboardText();
    expect(res.ok).toBe(true);
    expect(res.text).toContain(CBP_MARKERS.PACKAGE_START);
    vi.unstubAllGlobals();
  });

  it('falls back gracefully to manual paste when clipboard permission is denied', async () => {
    const readText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    vi.stubGlobal('navigator', { clipboard: { readText } });

    const res = await readClipboardText();
    expect(res.ok).toBe(false);
    expect(res.errorMessage).toMatch(/manual/i);
    vi.unstubAllGlobals();
  });

  it('rejects ordinary manual text that lacks CBP markers', () => {
    const res = parseAndValidateCbpPackage('Just a normal ChatGPT conversation.');
    expect(res.ok).toBe(false);
  });

  it('preserves publish=true without bypassing explicit approval or pushing', async () => {
    const parsed = parseAndValidateCbpPackage(makeRawPackage({ publish: 'true' }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.package.publish).toBe(true);
    const workspace = createInMemoryWorkspace('wf-project');
    const plan = await prepareChangePlan(parsed.package, workspace);
    expect(plan.publishRequested).toBe(true);
    expect(plan.lifecycleState).toBe('PREPARED');
    expect(plan.applied).toBe(false);

    const adapter: GitHubApiAdapter = {
      getAuthorizedRepositories: async () => [SAMPLE_REPO],
      getBranches: async () => [
        { name: 'main', sha: 's1', isDefault: true, protected: true },
        { name: DEFAULT_SYNC_BRANCH, sha: 's2', isDefault: false, protected: false },
      ],
      getFile: async () => null,
      putFile: async () => ({
        sha: 'new-sha',
        commitSha: 'c-sha',
        commitUrl: 'https://github.com/octocat/bridge-app/commit/c-sha',
      }),
      deleteFile: async () => ({
        commitSha: 'd-sha',
        commitUrl: 'https://github.com/octocat/bridge-app/commit/d-sha',
      }),
    };

    // Must reject push before approval even when publish=true
    const blocked = await applyApprovedChangePlanToGitHub({
      plan,
      selectedRepository: SAMPLE_REPO.fullName,
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: [SAMPLE_REPO],
      adapter,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('PLAN_NOT_APPROVED');

    // Succeeds once explicitly approved & confirmed
    const approved = approveChangePlan(plan);
    const pushed = await applyApprovedChangePlanToGitHub({
      plan: approved,
      selectedRepository: SAMPLE_REPO.fullName,
      selectedBranch: DEFAULT_SYNC_BRANCH,
      explicitUserConfirmed: true,
      authorizedRepositories: [SAMPLE_REPO],
      adapter,
    });
    expect(pushed.ok).toBe(true);
    expect(pushed.commitUrl).toContain('commit/c-sha');
  });

  it('tracks cancellation and push failure cleanly with recovery guidance', async () => {
    const parsed = parseAndValidateCbpPackage(makeRawPackage());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const workspace = createInMemoryWorkspace('wf-project');
    const plan = await prepareChangePlan(parsed.package, workspace);
    const cancelled = cancelChangePlan(plan);
    expect(cancelled.lifecycleState).toBe('CANCELLED');
    expect(getErrorRecoveryGuidance('APPROVAL_CANCELLED')).toMatch(/No changes were pushed/i);

    expect(classifyGitHubError('HTTP 401 session expired')).toBe('EXPIRED_SESSION');
    expect(classifyGitHubError('HTTP 403 access denied')).toBe('REPOSITORY_ACCESS_DENIED');
    expect(classifyGitHubError('HTTP 409 sha conflict')).toBe('CHANGE_CONFLICT');
    expect(classifyGitHubError('Network fetch failed')).toBe('NETWORK_FAILURE');
  });

  it('records session-only activity entries without storing source code', () => {
    const entry = createActivityEntry({
      bundleId: 'wf-bundle-001',
      projectName: 'Workflow Demo',
      repository: 'octocat/bridge-app',
      branch: DEFAULT_SYNC_BRANCH,
      fileCount: 1,
      publishRequested: true,
      status: 'PUSH_SUCCESS',
      commitUrl: 'https://github.com/octocat/bridge-app/commit/abc',
      summary: 'Approved changes committed.',
    });

    const history = appendActivityEntry([], entry);
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe('PUSH_SUCCESS');
    expect(history[0]).not.toHaveProperty('content');
    expect(history[0]).not.toHaveProperty('preparedContent');
    expect(history[0]).not.toHaveProperty('token');
  });
});
