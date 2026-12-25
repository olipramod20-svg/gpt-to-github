export type ErrorRecoveryCategory =
  | 'INVALID_PACKAGE'
  | 'MISSING_GITHUB_CONNECTION'
  | 'REPOSITORY_ACCESS_DENIED'
  | 'INVALID_BRANCH'
  | 'CHANGE_CONFLICT'
  | 'APPROVAL_CANCELLED'
  | 'PUSH_FAILURE'
  | 'NETWORK_FAILURE'
  | 'EXPIRED_SESSION';

const RECOVERY_GUIDANCE: Record<ErrorRecoveryCategory, string> = {
  INVALID_PACKAGE:
    'Check that you copied the complete package from <<<CBP_PACKAGE_START>>> through <<<CBP_PACKAGE_END>>> and fix every listed validation error.',
  MISSING_GITHUB_CONNECTION:
    'Open the GitHub Connection tab and connect a configured GitHub App before pushing changes.',
  REPOSITORY_ACCESS_DENIED:
    'Confirm the GitHub App is installed on that repository with Contents (Read & Write) permission, or pick another authorized repository.',
  INVALID_BRANCH:
    'Select a valid existing branch in the Repositories tab (default sync branch is bridge-sync).',
  CHANGE_CONFLICT:
    'Review the conflicting file operations in Change Preview. Re-sync or request a fresh CBP package targeting the current file state.',
  APPROVAL_CANCELLED:
    'No changes were pushed. Re-parse the package whenever you are ready to create a new change plan.',
  PUSH_FAILURE:
    'Inspect the per-file commit results below. Resolve any conflict or API error and re-run approval before pushing again.',
  NETWORK_FAILURE:
    'Check your internet connection and verify the backend API endpoint is reachable, then retry.',
  EXPIRED_SESSION:
    'Your GitHub session has expired. Reconnect GitHub to continue without exposing credentials.',
};

export function getErrorRecoveryGuidance(category: ErrorRecoveryCategory): string {
  return RECOVERY_GUIDANCE[category];
}

export function classifyGitHubError(message: string): ErrorRecoveryCategory {
  const lower = message.toLowerCase();
  if (lower.includes('401') || lower.includes('expired') || lower.includes('unauthenticated')) {
    return 'EXPIRED_SESSION';
  }
  if (lower.includes('403') || lower.includes('unauthorized') || lower.includes('access denied')) {
    return 'REPOSITORY_ACCESS_DENIED';
  }
  if (lower.includes('branch')) {
    return 'INVALID_BRANCH';
  }
  if (lower.includes('conflict') || lower.includes('409') || lower.includes('sha')) {
    return 'CHANGE_CONFLICT';
  }
  if (lower.includes('network') || lower.includes('fetch') || lower.includes('offline')) {
    return 'NETWORK_FAILURE';
  }
  return 'PUSH_FAILURE';
}
