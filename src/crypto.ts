// Cryptographic helpers for BriefReady Worker.
// PBKDF2-SHA256 is used instead of scrypt because Cloudflare Workers Web Crypto
// does not expose scrypt. This is a documented free-tier compatibility downgrade.

export async function sha256Hex(data: string): Promise<string> {
  const input = new TextEncoder().encode(data);
  const hash = await crypto.subtle.digest('SHA-256', input);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveKey(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'PBKDF2' } as any,
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    true,
    ['sign', 'verify']
  );
}

export async function scryptHash(secret: string, salt: Uint8Array): Promise<string> {
  const derived = await deriveKey(secret, salt);
  const raw = await crypto.subtle.exportKey('raw', derived);
  const rawBuf = raw instanceof ArrayBuffer ? raw : new Uint8Array(0);
  const saltHex = Array.from(salt, (b) => b.toString(16).padStart(2, '0')).join('');
  const hashHex = Array.from(new Uint8Array(rawBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  return saltHex + ':' + hashHex;
}

export async function verifyScrypt(secret: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 2 || !/^[0-9a-f]{32}$/i.test(parts[0]) || !/^[0-9a-f]{64}$/i.test(parts[1])) return false;
  const salt = new Uint8Array(parts[0].match(/[\da-f]{2}/gi)!.map((h) => parseInt(h, 16)));
  const expected = parts[1];
  const actual = await scryptHash(secret, salt);
  const actualBytes = new TextEncoder().encode(actual.split(':')[1]);
  const expectedBytes = new TextEncoder().encode(expected.toLowerCase());
  // Compare every byte so the first differing digest position does not affect timing.
  let difference = actualBytes.length ^ expectedBytes.length;
  for (let i = 0; i < Math.max(actualBytes.length, expectedBytes.length); i++) {
    difference |= (actualBytes[i] ?? 0) ^ (expectedBytes[i] ?? 0);
  }
  return difference === 0;
}

export function randomToken(bytes = 36): string {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function uid(): string {
  return randomToken(16);
}

export function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

export function nowIso(): string {
  return new Date().toISOString();
}
