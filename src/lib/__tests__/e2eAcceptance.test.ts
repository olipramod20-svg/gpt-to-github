import { describe, expect, it, vi } from 'vitest';
import {
  appendActivityEntry,
  createActivityEntry,
} from '../activity';
import type { ActivityEntry } from '../activity';
import { parseAndValidateCbpPackage } from '../cbp';
import {
  createInMemoryDeploymentStore,
  runDeploymentPipeline,
} from '../deployment';
import type {
  BuildRunnerAdapter,
  DeploymentProviderAdapter,
} from '../deployment';
import {
  approveChangePlan,
  createInMemoryWorkspace,
  prepareChangePlan,
} from '../fileManager';
import {
  applyApprovedChangePlanToGitHub,
  createInMemoryBundleIdStore,
  doesPackageMatchSelectedRepository,
} from '../github';
import type { GitHubApiAdapter, GitHubRepository } from '../github';

/**
 * Sample static website CBP package used for the Phase 8 end-to-end acceptance test.
 * All GitHub, build runner, and Cloudflare Pages calls in this suite are MOCKED.
 */
function buildSampleStaticPackage(options: {
  bundleId: string;
  publish: boolean;
}): string {
  return `<<<CBP_PACKAGE_START>>>
PROTOCOL: CBP
PROTOCOL_VERSION: 1.0
BUNDLE_ID: ${options.bundleId}
PROJECT_ID: demo-static-site
PROJECT_NAME: Demo Static Website
REPOSITORY: octocat/demo-static-site
BRANCH: bridge-sync
PUBLISH: ${options.publish ? 'true' : 'false'}

<<<CBP_FILE_START>>>
PATH: index.html
OPERATION: CREATE
<<<CBP_CONTENT_START>>>
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>CBP Sample Site</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main class="card">
      <h1>ChatGPT Code-to-Cloud Sample</h1>
      <p>Generated via CBP v1.0 and prepared for safe review before publishing.</p>
      <button id="actionBtn" type="button">Click me</button>
      <p id="statusText" aria-live="polite"></p>
    </main>
    <script src="script.js"></script>
  </body>
</html>
<<<CBP_CONTENT_END>>>
<<<CBP_FILE_END>>>

<<<CBP_FILE_START>>>
PATH: style.css
OPERATION: CREATE
<<<CBP_CONTENT_START>>>
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, sans-serif;
  background: #0f172a;
  color: #f8fafc;
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: 16px;
}
.card {
  max-width: 480px;
  width: 100%;
  background: #1e293b;
  border-radius: 12px;
  padding: 24px;
}
button {
  background: #38bdf8;
  color: #0f172a;
  border: 0;
  border-radius: 8px;
  padding: 10px 16px;
  font-weight: 600;
  cursor: pointer;
}
<<<CBP_CONTENT_END>>>
<<<CBP_FILE_END>>>

<<<CBP_FILE_START>>>
PATH: script.js
OPERATION: CREATE
<<<CBP_CONTENT_START>>>
const button = document.getElementById('actionBtn');
const statusText = document.getElementById('statusText');
let clicks = 0;

if (button && statusText) {
  button.addEventListener('click', () => {
    clicks += 1;
    statusText.textContent = \`Button clicked \${clicks} time(s).\`;
  });
}
<<<CBP_CONTENT_END>>>
<<<CBP_FILE_END>>>
<<<CBP_PACKAGE_END>>>`;
}

const MOCK_REPO: GitHubRepository = {
  id: 1001,
  owner: 'octocat',
  name: 'demo-static-site',
  fullName: 'octocat/demo-static-site',
  defaultBranch: 'main',
  private: true,
  permissions: { pull: true, push: true },
};

function createMockGitHubAdapter(): GitHubApiAdapter {
  return {
    getAuthorizedRepositories: vi.fn(async () => [MOCK_REPO]),
    getBranches: vi.fn(async () => [
      { name: 'main', sha: 'base-sha-001', isDefault: true, protected: false },
      { name: 'bridge-sync', sha: 'base-sha-002', isDefault: false, protected: false },
    ]),
    getFile: vi.fn(async () => null),
    putFile: vi.fn(async ({ path }) => ({
      sha: `mock-sha-${path}`,
      commitSha: 'mock-commit-sha-001',
      commitUrl: 'https://github.com/octocat/demo-static-site/commit/mock-commit-sha-001',
    })),
    deleteFile: vi.fn(async () => ({
      commitSha: 'mock-delete-sha-001',
      commitUrl: 'https://github.com/octocat/demo-static-site/commit/mock-delete-sha-001',
    })),
  };
}

function createMockBuildRunner(): BuildRunnerAdapter {
  return {
    runIsolatedBuild: vi.fn(async () => ({
      ok: true,
      status: 'PASSED' as const,
      logs: '[MOCK] Static files verified cleanly.',
      durationMs: 120,
    })),
    runIsolatedTests: vi.fn(async () => ({
      status: 'NO_TEST_SCRIPT' as const,
      summary: 'No test script declared for static site.',
      logs: '[MOCK] Skipped tests (NO_TEST_SCRIPT).',
    })),
  };
}

function createMockDeploymentProvider(): DeploymentProviderAdapter {
  return {
    deployStaticSite: vi.fn(async (req) => ({
      deploymentId: `mock-deploy-${req.bundleId}`,
      deploymentUrl: 'https://demo-static-site.pages.dev',
      deployedAt: '2026-12-25T00:00:00.000Z',
    })),
  };
}

const MOCK_CF_ENV = {
  CLOUDFLARE_ACCOUNT_ID: 'mock-account-id',
  CLOUDFLARE_API_TOKEN: 'mock-api-token-value',
  CLOUDFLARE_PAGES_PROJECT: 'demo-static-site',
};

describe('Phase 8 End-to-End Acceptance Workflow (Mocked External Services)', () => {
  it('completes full workflow with publish=true (push -> detect -> build -> mock deploy -> activity)', async () => {
    let activity: ActivityEntry[] = [];

    // 1. Parse & validate CBP package
    const raw = buildSampleStaticPackage({
      bundleId: 'e2e-publish-true-001',
      publish: true,
    });
    const parsed = parseAndValidateCbpPackage(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.package.files.map((f) => f.path)).toEqual([
      'index.html',
      'style.css',
      'script.js',
    ]);
    expect(
      doesPackageMatchSelectedRepository(
        parsed.package.repository,
        'octocat/demo-static-site'
      )
    ).toBe(true);

    // 2. Prepare change plan & require explicit user approval
    const workspace = createInMemoryWorkspace({
      rootDir: '/mock-workspace',
      files: {},
    });
    const prepared = await prepareChangePlan(parsed.package, workspace);
    expect(prepared.status).toBe('PREPARED');
    expect(prepared.applied).toBe(false);
    expect(prepared.operations).toHaveLength(3);

    const approved = approveChangePlan(prepared);
    expect(approved.status).toBe('APPROVED');

    // 3. Apply approved plan via MOCKED GitHub adapter
    const ghAdapter = createMockGitHubAdapter();
    const ghResult = await applyApprovedChangePlanToGitHub({
      plan: approved,
      selectedRepository: 'octocat/demo-static-site',
      selectedBranch: 'bridge-sync',
      explicitUserConfirmed: true,
      authorizedRepositories: [MOCK_REPO],
      adapter: ghAdapter,
      bundleIdStore: createInMemoryBundleIdStore(),
    });
    expect(ghResult.ok).toBe(true);
    activity = appendActivityEntry(
      activity,
      createActivityEntry({
        bundleId: parsed.package.bundleId,
        projectName: parsed.package.projectName,
        repository: parsed.package.repository,
        branch: parsed.package.branch,
        fileCount: parsed.package.files.length,
        publishRequested: parsed.package.publish,
        status: 'PUSH_SUCCESS',
        commitUrl: ghResult.commitUrl,
        summary: '[MOCK] Committed 3 files to octocat/demo-static-site@bridge-sync',
      })
    );

    // 4. Run build detection, isolated build/test, and MOCKED Cloudflare Pages deployment
    const buildRunner = createMockBuildRunner();
    const deployProvider = createMockDeploymentProvider();
    const store = createInMemoryDeploymentStore();

    const pipeline = await runDeploymentPipeline({
      bundleId: parsed.package.bundleId,
      repository: parsed.package.repository,
      branch: parsed.package.branch,
      githubPushSucceeded: ghResult.ok,
      publishRequested: parsed.package.publish,
      authorizedForDeployment: true,
      filePaths: parsed.package.files.map((f) => f.path),
      env: MOCK_CF_ENV,
      buildRunner,
      deploymentProvider: deployProvider,
      deploymentStore: store,
    });

    expect(pipeline.status).toBe('DEPLOYED');
    expect(pipeline.detectedProject?.category).toBe('static-html');
    expect(pipeline.deploymentResult?.deploymentUrl).toBe(
      'https://demo-static-site.pages.dev'
    );
    expect(deployProvider.deployStaticSite).toHaveBeenCalledTimes(1);
    expect(activity).toHaveLength(1);
  });

  it('skips deployment when publish=false even after successful push and build', async () => {
    const raw = buildSampleStaticPackage({
      bundleId: 'e2e-publish-false-001',
      publish: false,
    });
    const parsed = parseAndValidateCbpPackage(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const deployProvider = createMockDeploymentProvider();
    const pipeline = await runDeploymentPipeline({
      bundleId: parsed.package.bundleId,
      repository: parsed.package.repository,
      branch: parsed.package.branch,
      githubPushSucceeded: true,
      publishRequested: parsed.package.publish,
      authorizedForDeployment: true,
      filePaths: parsed.package.files.map((f) => f.path),
      env: MOCK_CF_ENV,
      buildRunner: createMockBuildRunner(),
      deploymentProvider: deployProvider,
    });

    expect(pipeline.status).toBe('DEPLOYMENT_NOT_REQUESTED');
    expect(deployProvider.deployStaticSite).not.toHaveBeenCalled();
  });

  it('never runs build or deployment when GitHub push fails', async () => {
    const buildRunner = createMockBuildRunner();
    const deployProvider = createMockDeploymentProvider();

    const pipeline = await runDeploymentPipeline({
      bundleId: 'e2e-gh-fail-001',
      repository: 'octocat/demo-static-site',
      branch: 'bridge-sync',
      githubPushSucceeded: false,
      publishRequested: true,
      authorizedForDeployment: true,
      filePaths: ['index.html', 'style.css', 'script.js'],
      env: MOCK_CF_ENV,
      buildRunner,
      deploymentProvider: deployProvider,
    });

    expect(pipeline.status).toBe('WAITING_FOR_GITHUB');
    expect(buildRunner.runIsolatedBuild).not.toHaveBeenCalled();
    expect(deployProvider.deployStaticSite).not.toHaveBeenCalled();
  });
});
