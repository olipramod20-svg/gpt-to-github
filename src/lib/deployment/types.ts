export type PipelineDeploymentStatus =
  | 'WAITING_FOR_GITHUB'
  | 'GITHUB_PUSHED'
  | 'DETECTING_PROJECT'
  | 'BUILD_QUEUED'
  | 'BUILDING'
  | 'TESTING'
  | 'BUILD_FAILED'
  | 'TEST_FAILED'
  | 'READY_TO_DEPLOY'
  | 'DEPLOYING'
  | 'DEPLOYED'
  | 'DEPLOYMENT_FAILED'
  | 'DEPLOYMENT_NOT_REQUESTED'
  | 'CONFIGURATION_REQUIRED'
  | 'UNSUPPORTED_PROJECT';

export type ProjectCategory =
  | 'static-html'
  | 'vite-static'
  | 'react-vite'
  | 'unsupported';

export type LockfileType =
  | 'package-lock.json'
  | 'pnpm-lock.yaml'
  | 'yarn.lock'
  | 'bun.lockb'
  | 'none';

export interface DetectedProject {
  supported: boolean;
  category: ProjectCategory;
  framework: string;
  packageJsonFound: boolean;
  lockfile: LockfileType;
  buildCommand: string | null;
  testCommand: string | null;
  outputDir: string | null;
  requiredEnvVars: string[];
  reason: string;
}

export interface CloudflarePagesConfig {
  accountId: string;
  apiToken: string;
  pagesProjectName: string;
  deploymentBranch: string;
  buildCommand?: string;
  outputDir?: string;
}

export interface CloudflarePagesConfigResult {
  configured: boolean;
  state: 'ready' | 'configuration_required';
  missingEnvVars: string[];
  config?: CloudflarePagesConfig;
}

export interface BuildRunResult {
  ok: boolean;
  status: 'PASSED' | 'FAILED';
  logs: string;
  failureSummary?: string;
  durationMs: number;
}

export interface TestRunResult {
  status: 'PASSED' | 'FAILED' | 'NO_TEST_SCRIPT';
  summary: string;
  logs: string;
}

export interface DeploymentResult {
  ok: boolean;
  status: PipelineDeploymentStatus;
  provider: 'cloudflare-pages';
  bundleId: string;
  deploymentId?: string;
  deploymentUrl?: string;
  deployedAt?: string;
  failureSummary?: string;
}

export interface PipelineExecutionResult {
  bundleId: string;
  status: PipelineDeploymentStatus;
  stages: Array<{ stage: string; status: string }>;
  detectedProject?: DetectedProject;
  buildResult?: BuildRunResult;
  testResult?: TestRunResult;
  deploymentResult?: DeploymentResult;
  failureSummary?: string;
  retryable: boolean;
}

export interface BuildRunnerAdapter {
  runIsolatedBuild(params: {
    repository: string;
    branch: string;
    bundleId: string;
    buildCommand: string;
    outputDir: string;
    timeoutMs: number;
  }): Promise<BuildRunResult>;
  runIsolatedTests(params: {
    repository: string;
    branch: string;
    bundleId: string;
    testCommand: string;
    timeoutMs: number;
  }): Promise<TestRunResult>;
}

export interface DeploymentProviderAdapter {
  deployStaticSite(params: {
    bundleId: string;
    repository: string;
    branch: string;
    outputDir: string;
    config: CloudflarePagesConfig;
  }): Promise<{
    deploymentId: string;
    deploymentUrl: string;
    deployedAt: string;
  }>;
}

export interface DeploymentBundleStore {
  hasCompletedDeployment(bundleId: string): boolean;
  recordCompletedDeployment(result: DeploymentResult): void;
  getCompletedDeployment(bundleId: string): DeploymentResult | undefined;
}
