import type { CloudflarePagesConfigResult } from './types';

const REQUIRED_CF_ENV_VARS = [
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_PAGES_PROJECT',
] as const;

export function loadCloudflarePagesConfig(
  env: Record<string, string | undefined>,
  defaultBranch = 'bridge-sync'
): CloudflarePagesConfigResult {
  const missingEnvVars: string[] = [];

  for (const key of REQUIRED_CF_ENV_VARS) {
    const val = env[key];
    if (!val || val.trim().length === 0) {
      missingEnvVars.push(key);
    }
  }

  if (missingEnvVars.length > 0) {
    return {
      configured: false,
      state: 'configuration_required',
      missingEnvVars,
    };
  }

  return {
    configured: true,
    state: 'ready',
    missingEnvVars: [],
    config: {
      accountId: env.CLOUDFLARE_ACCOUNT_ID!.trim(),
      apiToken: env.CLOUDFLARE_API_TOKEN!.trim(),
      pagesProjectName: env.CLOUDFLARE_PAGES_PROJECT!.trim(),
      deploymentBranch: env.CLOUDFLARE_DEPLOYMENT_BRANCH?.trim() || defaultBranch,
      buildCommand: env.CLOUDFLARE_BUILD_COMMAND?.trim() || undefined,
      outputDir: env.CLOUDFLARE_OUTPUT_DIR?.trim() || undefined,
    },
  };
}
