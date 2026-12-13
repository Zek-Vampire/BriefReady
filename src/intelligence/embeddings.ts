import type { EmbeddingProvider } from './contracts';

export const EMBEDDING_MODEL = '@cf/baai/bge-small-en-v1.5';
export const EMBEDDING_DIMENSIONS = 384;
export const EMBEDDING_PREPROCESSING = 'exact-text-v1';
export const EMBEDDING_BATCH_LIMIT = 16;
// Without bundling a tokenizer for BGE's exact vocabulary, stay below 512
// tokens by enforcing a conservative UTF-8 byte ceiling (each token requires
// at least one input byte). This intentionally rejects long source clauses.
export const MAX_EMBEDDING_TEXT_BYTES = 400;

export function normalizeVector(value: unknown, dimensions = EMBEDDING_DIMENSIONS): number[] {
  if (!Array.isArray(value) || value.length !== dimensions ||
      value.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) {
    throw new Error('Invalid embedding vector.');
  }
  const norm = Math.sqrt(value.reduce((sum, entry) => sum + Number(entry) ** 2, 0));
  if (!Number.isFinite(norm) || norm <= 0) throw new Error('Invalid embedding norm.');
  return value.map((entry) => Number(entry) / norm);
}

export function cosine(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) throw new Error('Embedding dimension mismatch.');
  let dot = 0;
  for (let i = 0; i < left.length; i++) dot += left[i] * right[i];
  return Math.max(-1, Math.min(1, dot));
}

/** Vectors are persisted as little-endian IEEE-754 Float32 values. */
export function encodeVector(vector: number[]): ArrayBuffer {
  const normalized = normalizeVector(vector);
  const bytes = new ArrayBuffer(normalized.length * Float32Array.BYTES_PER_ELEMENT);
  const view = new DataView(bytes);
  normalized.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return bytes;
}

export function decodeVector(value: unknown, dimensions = EMBEDDING_DIMENSIONS): number[] {
  if (!Number.isSafeInteger(dimensions) || dimensions !== EMBEDDING_DIMENSIONS) {
    throw new Error('Unsupported embedding dimensions.');
  }
  let bytes: Uint8Array;
  if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  else if (value instanceof Uint8Array) bytes = value;
  else if (Array.isArray(value) && value.length === dimensions * 4 &&
      value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    bytes = Uint8Array.from(value);
  } else throw new Error('Stored embedding bytes are invalid.');
  if (bytes.byteLength !== dimensions * 4) throw new Error('Stored embedding has an invalid byte length.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vector = Array.from({ length: dimensions }, (_, index) => view.getFloat32(index * 4, true));
  return normalizeVector(vector, dimensions);
}

export class WorkersAIEmbeddingProvider implements EmbeddingProvider {
  readonly model = EMBEDDING_MODEL;
  readonly dimensions = EMBEDDING_DIMENSIONS;

  constructor(private readonly ai: Pick<Ai, 'run'>) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (!texts.length || texts.length > EMBEDDING_BATCH_LIMIT) throw new Error('Invalid embedding batch size.');
    if (texts.some((text) => !text.trim() || new TextEncoder().encode(text).byteLength > MAX_EMBEDDING_TEXT_BYTES)) {
      throw new Error(`Embedding input is empty or exceeds the conservative ${MAX_EMBEDDING_TEXT_BYTES}-byte input bound.`);
    }
    const response = await this.ai.run(EMBEDDING_MODEL, { text: texts, pooling: 'cls' }) as { data?: unknown };
    if (!Array.isArray(response?.data) || response.data.length !== texts.length) {
      throw new Error('Embedding provider returned an unexpected number of vectors.');
    }
    return response.data.map((vector) => normalizeVector(vector));
  }
}

export class FixtureEmbeddingProvider implements EmbeddingProvider {
  readonly model = 'fixture-hash-embedding-v1';
  readonly dimensions: number;
  calls = 0;

  constructor(private readonly vectors: Record<string, number[]>, dimensions = EMBEDDING_DIMENSIONS) {
    this.dimensions = dimensions;
  }

  async embed(texts: string[]): Promise<number[][]> {
    this.calls++;
    return texts.map((text) => normalizeVector(this.vectors[text], this.dimensions));
  }
}
