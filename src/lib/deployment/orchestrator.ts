import { loadCloudflarePagesConfig } from './config';
import { detectProjectFromFiles, validateBuildCommand } from './projectDetector';
import { redactSecretsFromLogs } from './redact';
import type {
  BuildRunnerAdapter,
  BuildRunResult,
  DeploymentBundleStore,
  DeploymentProviderAdapter,
  DeploymentResult,
  PipelineExecutionResult,
  TestRunResult,
} from './types';

export const DEFAULT_BUILD_TIMEOUT_MS = 180_000; // 3 minutes

export function createInMemoryDeploymentStore(): DeploymentBundleStore {
  const completed = new Map<string, DeploymentResult>();
  return {
    hasCompletedDeployment(bundleId: string) {
      return completed.has(bundleId);
    },
    recordCompletedDeployment(result: DeploymentResult) {
      if (result.ok) {
        completed.set(result.bundleId, result);
      }
    },
    getCompletedDeployment(bundleId: string) {
      return completed.get(bundleId);
    },
  };
}

export interface RunPipelineParams {
  bundleId: string;
  repository: string;
  branch: string;
  githubPushSucceeded: boolean;
  publishRequested: boolean;
  authorizedForDeployment: boolean;
  filePaths: ReadonlyArray<string>;
  packageJsonRaw?: string;
  env: Record<string, string | undefined>;
  buildRunner: BuildRunnerAdapter;
  deploymentProvider: DeploymentProviderAdapter;
  deploymentStore?: DeploymentBundleStore;
  buildTimeoutMs?: number;
}

/**
 * Orchestrates build detection, isolated build/test execution, secret redaction,
 * duplicate deployment prevention, and Cloudflare Pages deployment.
 * Never executes arbitrary repository scripts inside Cloudflare Workers.
 */
export async function runDeploymentPipeline(
  params: RunPipelineParams
): Promise<PipelineExecutionResult> {
  const stages: Array<{ stage: string; status: string }> = [];
  const timeoutMs = params.buildTimeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS;
  const knownSecrets = [
    params.env.CLOUDFLARE_API_TOKEN ?? '',
    params.env.GITHUB_CLIENT_SECRET ?? '',
    params.env.SESSION_SECRET ?? '',
  ].filter(Boolean);

  if (!params.githubPushSucceeded) {
    stages.push({ stage: 'GitHub Push', status: 'FAILED' });
    return {
      bundleId: params.bundleId,
      status: 'WAITING_FOR_GITHUB',
      stages,
      failureSummary: 'GitHub push has not succeeded; build and deployment were skipped.',
      retryable: false,
    };
  }
  stages.push({ stage: 'GitHub Push', status: 'GITHUB_PUSHED' });

  // Prevent duplicate completed deployments for the same bundle
  if (params.deploymentStore?.hasCompletedDeployment(params.bundleId)) {
    const existing = params.deploymentStore.getCompletedDeployment(params.bundleId);
    stages.push({ stage: 'Deployment', status: 'SKIPPED_DUPLICATE' });
    return {
      bundleId: params.bundleId,
      status: 'DEPLOYED',
      stages,
      deploymentResult: existing,
      failureSummary: undefined,
      retryable: false,
    };
  }

  // Detect project type
  stages.push({ stage: 'Project Detection', status: 'DETECTING_PROJECT' });
  const detectedProject = detectProjectFromFiles(
    params.filePaths,
    params.packageJsonRaw
  );
  if (!detectedProject.supported || !detectedProject.outputDir) {
    stages.push({ stage: 'Project Detection', status: 'UNSUPPORTED_PROJECT' });
    return {
      bundleId: params.bundleId,
      status: 'UNSUPPORTED_PROJECT',
      stages,
      detectedProject,
      failureSummary: detectedProject.reason,
      retryable: false,
    };
  }

  if (!validateBuildCommand(detectedProject.buildCommand)) {
    stages.push({ stage: 'Build Validation', status: 'BUILD_FAILED' });
    return {
      bundleId: params.bundleId,
      status: 'BUILD_FAILED',
      stages,
      detectedProject,
      failureSummary: 'Detected build command failed safety validation.',
      retryable: false,
    };
  }

  // Run isolated build when required
  let buildResult: BuildRunResult;
  if (detectedProject.buildCommand) {
    stages.push({ stage: 'Build', status: 'BUILDING' });
    const rawBuild = await params.buildRunner.runIsolatedBuild({
      repository: params.repository,
      branch: params.branch,
      bundleId: params.bundleId,
      buildCommand: detectedProject.buildCommand,
      outputDir: detectedProject.outputDir,
      timeoutMs,
    });
    buildResult = {
      ...rawBuild,
      logs: redactSecretsFromLogs(rawBuild.logs, knownSecrets),
      failureSummary: rawBuild.failureSummary
        ? redactSecretsFromLogs(rawBuild.failureSummary, knownSecrets)
        : undefined,
    };

    if (!buildResult.ok) {
      stages.push({ stage: 'Build', status: 'BUILD_FAILED' });
      return {
        bundleId: params.bundleId,
        status: 'BUILD_FAILED',
        stages,
        detectedProject,
        buildResult,
        failureSummary: buildResult.failureSummary ?? 'Isolated build failed.',
        retryable: true,
      };
    }
    stages.push({ stage: 'Build', status: 'PASSED' });
  } else {
    buildResult = {
      ok: true,
      status: 'PASSED',
      logs: 'Static HTML/CSS/JS site requires no build step.',
      durationMs: 0,
    };
    stages.push({ stage: 'Build', status: 'NOT_REQUIRED' });
  }

  // Run automated tests if configured — NEVER invent passed tests when missing!
  let testResult: TestRunResult;
  if (detectedProject.testCommand) {
    stages.push({ stage: 'Tests', status: 'TESTING' });
    const rawTest = await params.buildRunner.runIsolatedTests({
      repository: params.repository,
      branch: params.branch,
      bundleId: params.bundleId,
      testCommand: detectedProject.testCommand,
      timeoutMs,
    });
    testResult = {
      ...rawTest,
      logs: redactSecretsFromLogs(rawTest.logs, knownSecrets),
      summary: redactSecretsFromLogs(rawTest.summary, knownSecrets),
    };

    if (testResult.status === 'FAILED') {
      stages.push({ stage: 'Tests', status: 'TEST_FAILED' });
      return {
        bundleId: params.bundleId,
        status: 'TEST_FAILED',
        stages,
        detectedProject,
        buildResult,
        testResult,
        failureSummary: testResult.summary || 'Automated tests failed.',
        retryable: true,
      };
    }
    stages.push({ stage: 'Tests', status: 'PASSED' });
  } else {
    testResult = {
      status: 'NO_TEST_SCRIPT',
      summary: 'No test script configured',
      logs: 'No test script found in repository configuration.',
    };
    stages.push({ stage: 'Tests', status: 'NO_TEST_SCRIPT' });
  }

  // Only deploy when CBP package explicitly requests publish: true
  if (!params.publishRequested) {
    stages.push({ stage: 'Deployment', status: 'DEPLOYMENT_NOT_REQUESTED' });
    return {
      bundleId: params.bundleId,
      status: 'DEPLOYMENT_NOT_REQUESTED',
      stages,
      detectedProject,
      buildResult,
      testResult,
      retryable: false,
    };
  }

  if (!params.authorizedForDeployment) {
    stages.push({ stage: 'Deployment', status: 'UNAUTHORIZED' });
    return {
      bundleId: params.bundleId,
      status: 'DEPLOYMENT_FAILED',
      stages,
      detectedProject,
      buildResult,
      testResult,
      failureSummary: 'Deployment rejected: not authorized for this repository or user.',
      retryable: false,
    };
  }

  const cfConfig = loadCloudflarePagesConfig(params.env, params.branch);
  if (!cfConfig.configured || !cfConfig.config) {
    stages.push({ stage: 'Deployment', status: 'CONFIGURATION_REQUIRED' });
    return {
      bundleId: params.bundleId,
      status: 'CONFIGURATION_REQUIRED',
      stages,
      detectedProject,
      buildResult,
      testResult,
      failureSummary: `Cloudflare Pages configuration required. Missing: ${cfConfig.missingEnvVars.join(', ')}.`,
      retryable: false,
    };
  }

  stages.push({ stage: 'Deployment', status: 'DEPLOYING' });
  try {
    const deployed = await params.deploymentProvider.deployStaticSite({
      bundleId: params.bundleId,
      repository: params.repository,
      branch: params.branch,
      outputDir: cfConfig.config.outputDir ?? detectedProject.outputDir,
      config: cfConfig.config,
    });

    const deploymentResult: DeploymentResult = {
      ok: true,
      status: 'DEPLOYED',
      provider: 'cloudflare-pages',
      bundleId: params.bundleId,
      deploymentId: deployed.deploymentId,
      deploymentUrl: deployed.deploymentUrl,
      deployedAt: deployed.deployedAt,
    };

    params.deploymentStore?.recordCompletedDeployment(deploymentResult);
    stages.push({ stage: 'Deployment', status: 'DEPLOYED' });

    return {
      bundleId: params.bundleId,
      status: 'DEPLOYED',
      stages,
      detectedProject,
      buildResult,
      testResult,
      deploymentResult,
      retryable: false,
    };
  } catch (error) {
    const message = redactSecretsFromLogs(
      error instanceof Error ? error.message : 'Cloudflare Pages deployment failed.',
      knownSecrets
    );
    const deploymentResult: DeploymentResult = {
      ok: false,
      status: 'DEPLOYMENT_FAILED',
      provider: 'cloudflare-pages',
      bundleId: params.bundleId,
      failureSummary: message,
    };
    stages.push({ stage: 'Deployment', status: 'DEPLOYMENT_FAILED' });

    return {
      bundleId: params.bundleId,
      status: 'DEPLOYMENT_FAILED',
      stages,
      detectedProject,
      buildResult,
      testResult,
      deploymentResult,
      failureSummary: message,
      retryable: true,
    };
  }
}
