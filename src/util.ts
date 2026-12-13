// Shared utility functions used by both index.ts and services.ts

export class RequestBodyError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'RequestBodyError';
  }
}

export async function jsonObject<T>(request: { json(): Promise<unknown> }): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new RequestBodyError(400, 'Request body must contain valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RequestBodyError(422, 'Request body must be a JSON object.');
  }
  return body as T;
}

export function safeJson<T>(value: unknown, fallback: T): T {
  try { return JSON.parse(String(value)) as T; } catch { return fallback; }
}

export function firstRow<T>(result: { results: T[] | null }): T | null {
  const results = result.results;
  return results && results.length > 0 ? results[0] : null;
}

export function allRows<T>(result: { results: T[] | null }): T[] {
  return (result.results as T[] | null) ?? [];
}
