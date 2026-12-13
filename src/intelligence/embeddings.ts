import type { EmbeddingProvider } from './contracts';

export const EMBEDDING_MODEL = '@cf/baai/bge-small-en-v1.5';
export const EMBEDDING_DIMENSIONS = 384;
export const EMBEDDING_PREPROCESSING = 'exact-text-v1';
export const EMBEDDING_BATCH_LIMIT = 16;
export const MAX_EMBEDDING_TEXT_CHARS = 1200;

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

export function decodeVector(value: ArrayBuffer | Uint8Array, dimensions = EMBEDDING_DIMENSIONS): number[] {
  const bytes = value instanceof Uint8Array
    ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
    : value;
  if (bytes.byteLength !== dimensions * 4) throw new Error('Stored embedding has an invalid byte length.');
  const view = new DataView(bytes);
  const vector = Array.from({ length: dimensions }, (_, index) => view.getFloat32(index * 4, true));
  return normalizeVector(vector, dimensions);
}

export class WorkersAIEmbeddingProvider implements EmbeddingProvider {
  readonly model = EMBEDDING_MODEL;
  readonly dimensions = EMBEDDING_DIMENSIONS;

  constructor(private readonly ai: Pick<Ai, 'run'>) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (!texts.length || texts.length > EMBEDDING_BATCH_LIMIT) throw new Error('Invalid embedding batch size.');
    if (texts.some((text) => !text.trim() || text.length > MAX_EMBEDDING_TEXT_CHARS)) {
      throw new Error('Embedding input is empty or exceeds the safe 512-token input bound.');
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
