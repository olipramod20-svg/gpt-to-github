const REDACTION_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /((?:API_TOKEN|TOKEN|SECRET|PASSWORD|PRIVATE_KEY|CLIENT_SECRET)\s*[:=]\s*)['"]?[^\s'"]+['"]?/gi,
];

/**
 * Redacts known tokens, private keys, and caller-provided secrets from build/test logs.
 */
export function redactSecretsFromLogs(
  rawLogs: string,
  knownSecrets: ReadonlyArray<string> = []
): string {
  let sanitized = rawLogs;

  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }

  for (const pattern of REDACTION_PATTERNS) {
    sanitized = sanitized.replace(pattern, (match, prefix?: string) => {
      if (prefix && typeof prefix === 'string' && match.startsWith(prefix)) {
        return `${prefix}[REDACTED]`;
      }
      return '[REDACTED]';
    });
  }

  return sanitized;
}
