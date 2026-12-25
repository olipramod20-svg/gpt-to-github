import { computeSha256Hex } from '../../src/lib/fileManager';

export const SESSION_COOKIE_NAME = 'cbp_session' as const;
export const CSRF_HEADER_NAME = 'x-csrf-token' as const;
export const MAX_REQUEST_BYTES = 600 * 1024; // 600 KiB

export function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashSessionToken(token: string): Promise<string> {
  return computeSha256Hex(token);
}

export function constantTimeEqual(
  expected: string | undefined,
  received: string | undefined
): boolean {
  if (!expected || !received || expected.length !== received.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return diff === 0;
}

export function parseSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const value = pair.slice(idx + 1).trim();
      if (value.length === 0) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        // Treat malformed percent-encoding as an invalid cookie instead of throwing 500.
        return null;
      }
    }
  }
  return null;
}

export function buildSessionCookie(
  token: string,
  maxAgeSeconds: number,
  isProduction: boolean
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isProduction) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(isProduction: boolean): string {
  return buildSessionCookie('', 0, isProduction);
}

export function isOriginAllowed(
  requestOrigin: string | undefined,
  allowedOriginConfig: string | undefined
): boolean {
  if (!requestOrigin) return true; // Same-origin non-CORS requests omit Origin
  if (!allowedOriginConfig) return false;
  const allowedList = allowedOriginConfig
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const normalized = requestOrigin.replace(/\/+$/, '');
  return allowedList.includes(normalized);
}

export function createWorkerRateLimiter(maxRequests = 60, windowMs = 60_000) {
  const hits = new Map<string, number[]>();

  return function check(key: string, now = Date.now()): {
    allowed: boolean;
    remaining: number;
  } {
    const cutoff = now - windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      hits.set(key, recent);
      return { allowed: false, remaining: 0 };
    }
    recent.push(now);
    hits.set(key, recent);
    return { allowed: true, remaining: Math.max(0, maxRequests - recent.length) };
  };
}
