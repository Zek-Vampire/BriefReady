// Cryptographic helpers for BriefReady Worker.
// Keep password records compatible with Siddharth/app/identity.py. The current
// Worker compatibility date includes node:crypto's scrypt implementation.

import { scrypt as nodeScrypt } from 'node:crypto';

const SCRYPT_BYTES = 64;
const SCRYPT_OPTIONS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const LEGACY_WORKER_PBKDF2_ITERATIONS = 100_000;
const SCRYPT_RECORD_VERSION = 'scrypt$v1$32768$8$1';

export async function sha256Hex(data: string): Promise<string> {
  const input = new TextEncoder().encode(data);
  const hash = await crypto.subtle.digest('SHA-256', input);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function deriveScrypt(secret: string, salt: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    nodeScrypt(secret, salt, SCRYPT_BYTES, SCRYPT_OPTIONS, (error, derived) => {
      if (error) reject(error);
      else resolve(new Uint8Array(derived));
    });
  });
}

async function deriveLegacyWorkerBits(secret: string, salt: Uint8Array): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'PBKDF2' } as any,
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: LEGACY_WORKER_PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

export async function hashPassword(secret: string, salt: Uint8Array): Promise<string> {
  const digest = await deriveScrypt(secret, salt);
  const saltHex = Array.from(salt, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const digestHex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${SCRYPT_RECORD_VERSION}$${saltHex}$${digestHex}`;
}

export async function burnPasswordHash(secret: string): Promise<void> {
  await deriveScrypt(secret, new Uint8Array(16));
}

export async function verifyPassword(
  secret: string,
  stored: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  const versioned = stored.split('$');
  if (versioned.length === 7 && versioned.slice(0, 5).join('$') === SCRYPT_RECORD_VERSION &&
      /^[0-9a-f]{32}$/i.test(versioned[5]) && /^[0-9a-f]{128}$/i.test(versioned[6])) {
    const salt = Uint8Array.from(versioned[5].match(/[\da-f]{2}/gi)!, (h) => parseInt(h, 16));
    const expected = Uint8Array.from(versioned[6].match(/[\da-f]{2}/gi)!, (h) => parseInt(h, 16));
    return { valid: equalBytes(await deriveScrypt(secret, salt), expected), needsRehash: false };
  }

  // Python and the original Worker stored legacy hashes as salt:digest. The
  // original Worker accidentally used PBKDF2 in that shape; recognize both and
  // upgrade valid legacy records to the versioned scrypt record on login.
  const legacy = stored.split(':');
  if (legacy.length === 2 && /^[0-9a-f]{32}$/i.test(legacy[0])) {
    const salt = Uint8Array.from(legacy[0].match(/[\da-f]{2}/gi)!, (h) => parseInt(h, 16));
    if (/^[0-9a-f]{128}$/i.test(legacy[1])) {
      const expected = Uint8Array.from(legacy[1].match(/[\da-f]{2}/gi)!, (h) => parseInt(h, 16));
      const actual = await deriveScrypt(secret, salt);
      return { valid: equalBytes(actual, expected), needsRehash: equalBytes(actual, expected) };
    }
    // The previous Worker used 32-byte PBKDF2 output; retain a dedicated
    // fallback for accounts created by that version (same salt:digest shape).
    if (/^[0-9a-f]{64}$/i.test(legacy[1])) {
      const expected = Uint8Array.from(legacy[1].match(/[\da-f]{2}/gi)!, (h) => parseInt(h, 16));
      const actual = await deriveLegacyWorkerBits(secret, salt);
      return { valid: equalBytes(actual, expected), needsRehash: equalBytes(actual, expected) };
    }
  }
  return { valid: false, needsRehash: false };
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
