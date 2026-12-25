const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest for UTF-8 text using Web Crypto.
 * Works natively in modern browsers and Node.js 18+ / Vitest.
 */
export async function computeSha256Hex(content: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SHA-256 API is unavailable in this environment.');
  }
  const encoded = textEncoder.encode(content);
  const digest = await subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export function formatShortHash(hash: string | null): string {
  if (!hash) return '—';
  return hash.slice(0, 12);
}
