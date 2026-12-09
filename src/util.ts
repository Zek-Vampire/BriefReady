// Shared utility functions used by both index.ts and services.ts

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
