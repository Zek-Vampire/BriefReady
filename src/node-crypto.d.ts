declare module 'node:crypto' {
  export function scrypt(
    password: string | Uint8Array,
    salt: string | Uint8Array,
    keyLength: number,
    options: { N: number; r: number; p: number; maxmem: number },
    callback: (error: Error | null, derivedKey: Uint8Array) => void
  ): void;
}
