// D1-based document storage for BriefReady Cloudflare Worker.
//
// Free-tier compatible: stores document blobs in D1 (no R2, no paid services).
// Documents are chunked across D1 rows to stay within D1 row/value size limits.

import { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

// D1 row value limit is approximately 2MB. We chunk at 1MB to stay safely under.
const CHUNK_SIZE = 1024 * 1024; // 1 MiB per chunk

// Maximum upload size (10 MiB, matching the original application limit)
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Per-project storage quota: 100 MiB (well within 500 MB D1 free limit)
export const PROJECT_QUOTA_BYTES = 100 * 1024 * 1024;

export class StorageError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'StorageError';
  }
}

export class Missing extends StorageError {
  constructor(key: string) {
    super('missing', `The stored file is missing: ${key}`);
  }
}

export interface DocumentMeta {
  sha256: string;
  size: number;
  chunkCount: number;
  chunkSize: number;
  uploaded: string;
}

function keyFor(project: string, sha256: string, ext: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256 || '')) {
    throw new StorageError('invalid_key', 'Refusing to build a storage key from an invalid checksum.');
  }
  const clean = (ext || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
  const projectKey = project.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
  if (!projectKey) throw new StorageError('invalid_key', 'Refusing to build a storage key for an invalid project.');
  return `${projectKey}/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.${clean}`;
}

async function ensureDocStoreTable(db: D1Database): Promise<void> {
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS document_store (
      key           TEXT PRIMARY KEY,
      project       TEXT NOT NULL,
      sha256        TEXT NOT NULL,
      size          INTEGER NOT NULL,
      chunk_count   INTEGER NOT NULL,
      chunk_size    INTEGER NOT NULL,
      uploaded      TEXT NOT NULL
    )
  `).run();

  await db.prepare(`
    CREATE TABLE IF NOT EXISTS document_chunks (
      key         TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      data        TEXT NOT NULL,
      PRIMARY KEY (key, chunk_index)
    )
  `).run();

  await db.prepare(`CREATE INDEX IF NOT EXISTS doc_store_project ON document_store(project)`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS doc_chunks_key ON document_chunks(key, chunk_index)`).run();
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(binary);
}

export async function putDocument(
  db: D1Database,
  project: string,
  data: ArrayBuffer,
  sha256: string,
  ext: string
): Promise<{ key: string; meta: DocumentMeta }> {
  await ensureDocStoreTable(db);

  const size = data.byteLength;
  if (size > MAX_UPLOAD_BYTES) {
    throw new StorageError('too_large', `Files may be at most ${MAX_UPLOAD_BYTES / (1024 * 1024)} MiB.`);
  }

  // Verify checksum
  const hash = await crypto.subtle.digest('SHA-256', data);
  const actualHash = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  if (actualHash !== sha256) {
    throw new StorageError('checksum_mismatch', 'Checksum does not match the bytes supplied.');
  }

  const storageKey = keyFor(project, sha256, ext);

  // Check if already stored (content-addressed)
  const existing = await db.prepare(
    `SELECT size FROM document_store WHERE key = ?`
  ).bind(storageKey).first<{ size: number }>();
  if (existing) {
    return {
      key: storageKey,
      meta: {
        sha256,
        size: existing.size,
        chunkCount: Math.ceil(existing.size / CHUNK_SIZE),
        chunkSize: CHUNK_SIZE,
        uploaded: '',
      },
    };
  }

  const uploaded = new Date().toISOString();
  const chunkCount = Math.ceil(size / CHUNK_SIZE);

  // The quota predicate and metadata reservation run in the same D1 batch as chunks.
  // This prevents two concurrent requests from both passing a stale SUM(size) check.
  const stmts: D1PreparedStatement[] = [];
  stmts.push(db.prepare(
    `INSERT OR IGNORE INTO document_store(key, project, sha256, size, chunk_count, chunk_size, uploaded)
     SELECT ?,?,?,?,?,?,? WHERE
       (SELECT COALESCE(SUM(size),0) FROM document_store WHERE project=?) + ? <= ?`
  ).bind(storageKey, project, sha256, size, chunkCount, CHUNK_SIZE, uploaded, project, size, PROJECT_QUOTA_BYTES));
  const buf = new Uint8Array(data);
  for (let i = 0; i < chunkCount; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, size);
    const chunkBytes = buf.slice(start, end);
    const chunkBase64 = uint8ToBase64(chunkBytes);
    stmts.push(
      db.prepare(
        `INSERT OR IGNORE INTO document_chunks(key, chunk_index, data)
         SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM document_store WHERE key=?)`
      ).bind(storageKey, i, chunkBase64, storageKey)
    );
  }
  await db.batch(stmts);
  const reserved = await db.prepare('SELECT size,chunk_count FROM document_store WHERE key=? AND project=?').bind(storageKey, project).first<{ size: number; chunk_count: number }>();
  if (!reserved) throw new StorageError('quota_exceeded', `Project storage quota of ${PROJECT_QUOTA_BYTES / (1024 * 1024)} MiB would be exceeded.`);
  if (reserved.size !== size || reserved.chunk_count !== chunkCount) throw new StorageError('storage_conflict', 'A stored document has inconsistent metadata.');

  return {
    key: storageKey,
    meta: {
      sha256,
      size,
      chunkCount,
      chunkSize: CHUNK_SIZE,
      uploaded,
    },
  };
}

export async function getDocument(db: D1Database, key: string): Promise<ArrayBuffer> {
  await ensureDocStoreTable(db);

  const meta = await db.prepare(
    `SELECT size, chunk_count FROM document_store WHERE key = ?`
  ).bind(key).first<{ size: number; chunk_count: number }>();
  if (!meta) throw new Missing(key);

  const chunks = await db.prepare(
    `SELECT chunk_index, data FROM document_chunks WHERE key = ? ORDER BY chunk_index`
  ).bind(key).all<{ chunk_index: number; data: string }>();

  const rows = chunks.results ?? [];
  if (rows.length !== meta.chunk_count) {
    throw new StorageError('corrupt', 'Document chunks are incomplete.');
  }

  const totalSize = meta.size;
  const combined = new Uint8Array(totalSize);
  let offset = 0;
  for (const row of rows) {
    const chunkData = atob(row.data);
    const chunkBytes = new Uint8Array(chunkData.length);
    for (let i = 0; i < chunkData.length; i++) {
      chunkBytes[i] = chunkData.charCodeAt(i);
    }
    combined.set(chunkBytes, offset);
    offset += chunkBytes.length;
  }

  return combined.buffer;
}

export async function documentSize(db: D1Database, key: string): Promise<number> {
  await ensureDocStoreTable(db);
  const row = await db.prepare(`SELECT size FROM document_store WHERE key = ?`).bind(key).first<{ size: number }>();
  if (!row) throw new Missing(key);
  return row.size;
}

export async function documentExists(db: D1Database, key: string): Promise<boolean> {
  try {
    await ensureDocStoreTable(db);
    const row = await db.prepare(`SELECT 1 FROM document_store WHERE key = ?`).bind(key).first();
    return Boolean(row);
  } catch {
    return false;
  }
}

export async function deleteDocument(db: D1Database, key: string): Promise<void> {
  await ensureDocStoreTable(db);
  await db.prepare(`DELETE FROM document_chunks WHERE key = ?`).bind(key).run();
  await db.prepare(`DELETE FROM document_store WHERE key = ?`).bind(key).run();
}

export async function projectTotalBytes(db: D1Database, project: string): Promise<number> {
  await ensureDocStoreTable(db);
  const row = await db.prepare(
    `SELECT COALESCE(SUM(size), 0) AS total FROM document_store WHERE project = ?`
  ).bind(project).first<{ total: number }>();
  return row?.total ?? 0;
}
