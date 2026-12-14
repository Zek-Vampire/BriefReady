import type { Env } from '../types';
import { check, Provider } from './contracts';
const enc = new TextEncoder();
export const bytes = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
export const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b));
export const b64url = (b: Uint8Array) => encode(b).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
export type Scope = { provider: Provider; organization_id: string; project: string; id: string };
async function params(env: Env, c: Scope, purpose: string, iv: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(env.DELIVERY_KEY!.match(/../g)!, (s) => parseInt(s, 16)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );
  return {
    key,
    algorithm: {
      name: 'AES-GCM',
      iv,
      additionalData: enc.encode(
        JSON.stringify([env.DELIVERY_KEY_ID, c.provider, c.organization_id, c.project, c.id, purpose]),
      ),
    },
  };
}
export async function seal(env: Env, c: Scope, purpose: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    { key, algorithm } = await params(env, c, purpose, iv);
  const data = await crypto.subtle.encrypt(algorithm, key, enc.encode(JSON.stringify(value)));
  return JSON.stringify([env.DELIVERY_KEY_ID, encode(iv), encode(new Uint8Array(data))]);
}
export async function unseal(env: Env, c: Scope, purpose: string, sealed: string) {
  try {
    const [version, iv, data] = JSON.parse(sealed);
    if (version !== env.DELIVERY_KEY_ID) throw Error();
    const { key, algorithm } = await params(env, c, purpose, bytes(iv));
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(algorithm, key, bytes(data))));
  } catch {
    check(false, 'Reconnect to restore provider access.', 503);
  }
}
