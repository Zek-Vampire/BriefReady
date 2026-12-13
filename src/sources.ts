import { auditStatement } from './audit';
// Multi-source document management and cloud-compatible extraction routes.
// Mirrors Siddharth/app/routers/sources_v1.py + Siddharth/app/services/sources.py.

import { AppHono, Env, MAX_UPLOAD_BYTES, PROJECT_QUOTA_BYTES, SourceFormat } from './types';
import { D1PreparedStatement } from '@cloudflare/workers-types';
import { HttpError, loadProject, requireCap } from './services';
import { atomicMutation, MutationPreconditionError } from './mutations';
import { prepareDocument, getDocument, documentExists, StorageError } from './storage';
import { uid, nowIso } from './crypto';
import { safeJson, jsonObject } from './util';
import { authorizationGuard, MutationActor } from './mutation-auth';

export const SOURCE_FORMATS: SourceFormat[] = [
  { ext: 'txt', family: 'text', extractor: 'worker-text', version: '1.0.0-cf' },
  { ext: 'md', family: 'text', extractor: 'worker-text', version: '1.0.0-cf' },
  { ext: 'markdown', family: 'text', extractor: 'worker-text', version: '1.0.0-cf' },
  { ext: 'csv', family: 'spreadsheet', extractor: 'worker-csv', version: '1.0.0-cf' },
  { ext: 'pdf', family: 'pdf', extractor: 'browser-worker', version: 'client-1.0' },
  { ext: 'docx', family: 'document', extractor: 'browser-worker', version: 'client-1.0' },
  { ext: 'xlsx', family: 'spreadsheet', extractor: 'browser-worker', version: 'client-1.0' },
];

const SERVER_EXTRACTABLE = new Set(['txt', 'md', 'markdown', 'csv']);
const ALL_SUPPORTED = new Set(SOURCE_FORMATS.map((f) => f.ext));

interface ExtractedSegment {
  ordinal: number;
  kind: string;
  text: string;
  start: number;
  end: number;
  locator: Record<string, unknown>;
}

function extractTextOrCsv(
  bytes: ArrayBuffer,
  ext: string
): {
  status: 'ok' | 'empty' | 'warning';
  extractor: string;
  extractor_version: string;
  text: string;
  segments: ExtractedSegment[];
  warnings: string[];
  meta: Record<string, unknown>;
} {
  const decoded = new TextDecoder('utf-8').decode(bytes);
  const normalized = decoded.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (!normalized.trim()) {
    return {
      status: 'empty',
      extractor: ext === 'csv' ? 'worker-csv' : 'worker-text',
      extractor_version: '1.0.0-cf',
      text: '',
      segments: [],
      warnings: ['Document contains no readable text.'],
      meta: { provenance: 'server_verified', verified: true },
    };
  }

  const segments: ExtractedSegment[] = [];
  if (ext === 'csv') {
    const lines = normalized.split('\n');
    let cursor = 0;
    let ordinal = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim()) {
        segments.push({
          ordinal: ordinal++,
          kind: i === 0 ? 'header' : 'row',
          text: line,
          start: cursor,
          end: cursor + line.length,
          locator: { sheet: 'Sheet1', row: i + 1 },
        });
      }
      cursor += line.length + 1;
    }
    return {
      status: 'ok',
      extractor: 'worker-csv',
      extractor_version: '1.0.0-cf',
      text: normalized,
      segments,
      warnings: [],
      meta: {
        provenance: 'server_verified',
        verified: true,
        sheets: [{ name: 'Sheet1', state: 'non_empty', rows: lines.filter((l) => l.trim()).length, filled_cells: segments.length }],
      },
    };
  }

  // Plain text / Markdown: segment by non-empty lines/paragraphs with exact offsets
  const lines = normalized.split('\n');
  let cursor = 0;
  let ordinal = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed) {
      const lead = line.length - line.trimStart().length;
      const start = cursor + lead;
      const end = start + trimmed.length;
      const kind = (ext === 'md' || ext === 'markdown') && /^#{1,6}\s/.test(trimmed) ? 'heading' : 'paragraph';
      segments.push({
        ordinal: ordinal++,
        kind,
        text: trimmed,
        start,
        end,
        locator: { line: i + 1 },
      });
    }
    cursor += line.length + 1;
  }

  return {
    status: 'ok',
    extractor: 'worker-text',
    extractor_version: '1.0.0-cf',
    text: normalized,
    segments,
    warnings: [],
    meta: { provenance: 'server_verified', verified: true },
  };
}

function prepareExtraction(
  db: D1Database,
  token: string,
  sourceId: string,
  versionId: string,
  result: {
    status: 'ok' | 'empty' | 'warning' | 'failed';
    extractor: string;
    extractor_version: string;
    text: string;
    segments: ExtractedSegment[];
    warnings: string[];
    meta: Record<string, unknown>;
  }
) {
  const extractionId = `ext_${uid().slice(0, 16)}`;
  const now = nowIso();
  const stmts = [
    db.prepare(`INSERT INTO source_extractions VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(
      extractionId,
      versionId,
      result.extractor,
      result.extractor_version,
      result.status,
      result.text,
      result.text.length,
      JSON.stringify(result.meta),
      JSON.stringify(result.warnings),
      now
    ),
    db.prepare(`UPDATE source_versions SET status=?, extraction_version=? WHERE id=?`).bind(
      result.status === 'failed' ? 'failed' : 'extracted',
      result.extractor_version,
      versionId
    ),
    db.prepare(`INSERT INTO source_events(project,source,version,label,detail,at) VALUES(?,?,?,?,?,?)`).bind(
      token,
      sourceId,
      versionId,
      'extraction_completed',
      JSON.stringify({ extraction: extractionId, status: result.status, extractor: result.extractor }),
      now
    ),
  ];

  for (const seg of result.segments) {
    stmts.push(
      db.prepare(`INSERT INTO source_segments VALUES(?,?,?,?,?,?,?,?)`).bind(
        `seg_${uid().slice(0, 16)}`,
        extractionId,
        seg.ordinal,
        seg.kind,
        seg.text,
        seg.start,
        seg.end,
        JSON.stringify(seg.locator)
      )
    );
  }
  return {stmts,view:{
    id: extractionId,
    status: result.status,
    extractor: result.extractor,
    extractor_version: result.extractor_version,
    char_count: result.text.length,
    warnings: result.warnings,
    meta: result.meta,
    created: now,
  }};
}

async function commitExtraction(db:D1Database, actor:MutationActor, token:string, source:string, version:string,
  status:string, action:'source.extracted'|'source.retry', statements:D1PreparedStatement[]) {
  const organizationId=await db.prepare('SELECT organization_id FROM projects WHERE token=?').bind(token).first<string>('organization_id');
  if(!organizationId) throw new HttpError(404,'Project unavailable.');
  statements.push(auditStatement(db,{organizationId,projectId:token,actorId:actor.userId},action,{type:'source',id:source},{version}));
  await atomicMutation(db,`SELECT 1 FROM sources s JOIN source_versions v ON v.project=s.project AND v.source=s.id
    WHERE s.project=? AND s.id=? AND s.removed=0 AND v.id=? AND v.status=?`,[token,source,version,status],statements,
    [authorizationGuard(token,actor,'source.upload')]);
}

async function buildVersionView(db: D1Database, v: any): Promise<Record<string, unknown>> {
  const extRow = await db.prepare(
    `SELECT * FROM source_extractions WHERE version=? ORDER BY created DESC, rowid DESC LIMIT 1`
  ).bind(v.id).first<any>();

  return {
    id: v.id,
    version: v.version,
    filename: v.filename,
    ext: v.ext,
    mime: v.mime,
    size: v.size,
    sha256: v.sha256,
    status: v.status,
    uploaded: v.uploaded,
    error: v.error_code ? { code: v.error_code, message: v.error_message ?? '' } : null,
    extraction: extRow
      ? {
          id: extRow.id,
          status: extRow.status,
          extractor: extRow.extractor,
          extractor_version: extRow.extractor_version,
          char_count: extRow.char_count,
          warnings: safeJson(extRow.warnings, []),
          meta: safeJson(extRow.meta, {}),
          created: extRow.created,
        }
      : null,
  };
}

export function registerSourceRoutes(app: AppHono): void {
  // POST /api/v1/projects/:token/sources
  app.post('/api/v1/projects/:token/sources', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'source.upload');
    const env = c.env;
    const token = c.req.param('token');
    const item = await loadProject(env.DB, token);

    const filename = (c.req.query('filename') || '').trim();
    if (!filename) return c.json({ code: 'filename_required', message: 'Filename is required.', detail: 'Filename is required.' }, 400);

    const label = (c.req.query('label') || '').trim() || filename;
    const distinct = c.req.query('distinct') === 'true';
    const versionOf = (c.req.query('version_of') || '').trim();
    const revParam = c.req.query('revision');
    if (revParam !== undefined) {
      const parsedRev = parseInt(revParam, 10);
      if (!Number.isFinite(parsedRev) || parsedRev !== item.revision) {
        return c.json({ code: 'stale_revision', message: 'Project changed. Reload before uploading.', detail: 'Project changed. Reload before uploading.' }, 409);
      }
    }

    const data = await c.req.arrayBuffer();
    if (!data || data.byteLength === 0) {
      return c.json({ code: 'empty_file', message: 'The uploaded file is empty.', detail: 'The uploaded file is empty.' }, 400);
    }
    if (data.byteLength > MAX_UPLOAD_BYTES) {
      return c.json({ code: 'too_large', message: `Files may be at most ${MAX_UPLOAD_BYTES / (1024 * 1024)} MiB.`, detail: `Files may be at most ${MAX_UPLOAD_BYTES / (1024 * 1024)} MiB.` }, 413);
    }

    const ext = filename.split('.').pop()?.toLowerCase() || '';
    if (!ALL_SUPPORTED.has(ext)) {
      return c.json({ code: 'unsupported_type', message: `'.${ext || '?'}' is not supported.`, detail: `'.${ext || '?'}' is not supported.` }, 415);
    }

    const sha256 = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
      (b) => b.toString(16).padStart(2, '0')
    ).join('');

    // Check content-addressed reuse
    if (versionOf) {
      const existingSrc = await env.DB.prepare(
        `SELECT * FROM sources WHERE id=? AND project=? AND removed=0`
      ).bind(versionOf, token).first<any>();
      if (!existingSrc) {
        return c.json({ code: 'source_not_found', message: 'Source not found.', detail: 'Source not found.' }, 404);
      }
      const sameVer = await env.DB.prepare(
        `SELECT * FROM source_versions WHERE source=? AND sha256=?`
      ).bind(versionOf, sha256).first<any>();
      if (sameVer) {
        const vv = await buildVersionView(env.DB, sameVer);
        const allVers = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM source_versions WHERE source=?`).bind(versionOf).first<{ cnt: number }>();
        return c.json({
          source: { id: existingSrc.id, label: existingSrc.label, created: existingSrc.created, updated: existingSrc.updated, current_version_id: existingSrc.current_version_id, version_count: allVers?.cnt ?? 1, current: vv },
          version: vv,
          reused: true,
          message: 'This exact file is already the recorded version.',
        }, 201);
      }
    } else if (!distinct) {
      const dup = await env.DB.prepare(
        `SELECT v.*, s.label AS source_label, s.created AS source_created, s.updated AS source_updated, s.current_version_id
         FROM source_versions v JOIN sources s ON s.id = v.source
         WHERE s.project=? AND s.removed=0 AND v.sha256=? LIMIT 1`
      ).bind(token, sha256).first<any>();
      if (dup) {
        const vv = await buildVersionView(env.DB, dup);
        const cntRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM source_versions WHERE source=?`).bind(dup.source).first<{ cnt: number }>();
        return c.json({
          source: { id: dup.source, label: dup.source_label, created: dup.source_created, updated: dup.source_updated, current_version_id: dup.current_version_id, version_count: cntRow?.cnt ?? 1, current: vv },
          version: vv,
          reused: true,
          message: `Reused existing source '${dup.source_label}' with identical content.`,
        }, 201);
      }
    }

    try {
      const stored = await prepareDocument(env.DB, token, data, sha256, ext);
      const { key } = stored;
      const now = nowIso();
      let sourceId = versionOf;
      let versionNum = 1;

      if (versionOf) {
        const maxRow = await env.DB.prepare(
          `SELECT COALESCE(MAX(version), 0) AS max_ver FROM source_versions WHERE source=?`
        ).bind(versionOf).first<{ max_ver: number }>();
        versionNum = (maxRow?.max_ver ?? 0) + 1;
      } else {
        sourceId = `src_${uid().slice(0, 16)}`;
      }

      const versionId = `ver_${uid().slice(0, 16)}`;
      const statements = stored.statements;
      const org=await env.DB.prepare('SELECT organization_id FROM projects WHERE token=?').bind(token).first<string>('organization_id');
      if(!org)throw new HttpError(404,'Project unavailable.');
      statements.push(auditStatement(env.DB,{organizationId:org,projectId:token,actorId:c.get('user')?.id??null},
        versionOf?'source.version_created':'source.created',{type:'source',id:sourceId},{source_id:sourceId,version:versionNum}));
      if (!versionOf) {
        statements.push(env.DB.prepare(`INSERT INTO sources VALUES(?,?,?,0,NULL,?,?)`).bind(sourceId, token, label, now, now));
      }
      statements.push(
        env.DB.prepare(`INSERT INTO source_versions VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?)`).bind(
          versionId, sourceId, token, versionNum, filename, ext,
          'application/octet-stream', data.byteLength, sha256, key, 'uploaded', now
        ),
        env.DB.prepare(`UPDATE sources SET current_version_id=?, updated=? WHERE id=? AND project=? AND removed=0`)
          .bind(versionId, now, sourceId, token),
        env.DB.prepare(`INSERT INTO source_events(project,source,version,label,detail,at) VALUES(?,?,?,?,?,?)`)
          .bind(token, sourceId, versionId, versionOf ? 'version_uploaded' : 'source_created', JSON.stringify({ filename, version: versionNum }), now),
        env.DB.prepare(`INSERT INTO events(project,label,at,before,after) VALUES(?,?,?,?,?)`)
          .bind(token, versionOf ? `Source updated: ${label}` : 'Source uploaded', now, '', filename),
      );
      const predicate = versionOf
        ? `SELECT 1 FROM sources WHERE id=? AND project=? AND removed=0
           AND ?=(SELECT COALESCE(MAX(version),0)+1 FROM source_versions WHERE source=?)`
        : `SELECT 1 FROM projects WHERE token=? AND NOT EXISTS (SELECT 1 FROM sources WHERE id=?)`;
      const predicateValues = versionOf
        ? [sourceId, token, versionNum, sourceId]
        : [token, sourceId];
      const extraction=SERVER_EXTRACTABLE.has(ext)
        ? prepareExtraction(env.DB,token,sourceId,versionId,extractTextOrCsv(data,ext)) : null;
      if(extraction) statements.push(...extraction.stmts);
      const mutationAuth = authorizationGuard(token, c.get('mutationActor' as never) as any, 'source.upload');
      const quota={sql:`SELECT 1 WHERE EXISTS(SELECT 1 FROM document_store WHERE key=? AND project=? AND sha256=? AND size=?)
        OR (SELECT COALESCE(SUM(size),0) FROM document_store WHERE project=?)+?<=?`,
        values:[key,token,sha256,data.byteLength,token,data.byteLength,PROJECT_QUOTA_BYTES]};
      try {
        await atomicMutation(env.DB,predicate,predicateValues,statements,[mutationAuth,quota]);
      } catch(error) {
        if(error instanceof MutationPreconditionError && !await env.DB.prepare(quota.sql).bind(...quota.values).first())
          throw new StorageError('quota_exceeded','Project storage quota would be exceeded.');
        throw error;
      }

      let extractionView: Record<string, unknown> | null = null;
      let versionStatus = 'uploaded';
      let message = `${filename} uploaded.`;

      if (extraction) {
        extractionView = extraction.view;
        versionStatus = 'extracted';
        message = `${filename} uploaded and extracted.`;
      } else {
        message = `${filename} uploaded. Browser-side extraction will process .${ext} content.`;
      }

      const versionView = {
        id: versionId,
        version: versionNum,
        filename,
        ext,
        mime: 'application/octet-stream',
        size: data.byteLength,
        sha256,
        status: versionStatus,
        uploaded: now,
        error: null,
        extraction: extractionView,
      };

      const cntRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM source_versions WHERE source=?`).bind(sourceId).first<{ cnt: number }>();
      return c.json({
        source: {
          id: sourceId,
          label,
          created: now,
          updated: now,
          current_version_id: versionId,
          version_count: cntRow?.cnt ?? 1,
          current: versionView,
        },
        version: versionView,
        reused: false,
        message,
      }, 201);
    } catch (exc) {
      if (exc instanceof StorageError) {
        return c.json({ code: exc.code, message: exc.message, detail: exc.message }, exc.code === 'too_large' ? 413 : exc.code === 'quota_exceeded' ? 507 : 500);
      }
      if (exc instanceof MutationPreconditionError) {
        return c.json({ code: 'stale_source', message: 'The source changed. Reload and try again.', detail: 'The source changed. Reload and try again.' }, 409);
      }
      throw exc;
    }
  });

  // POST /api/v1/projects/:token/sources/:source_id/versions/:version_id/extraction
  // Accepts browser-worker extraction results as UNTRUSTED data, validates structure & bounds,
  // and records explicit client_extracted provenance.
  app.post('/api/v1/projects/:token/sources/:source_id/versions/:version_id/extraction', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'source.upload');
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');

    const src = await env.DB.prepare(
      `SELECT * FROM sources WHERE id=? AND project=? AND removed=0`
    ).bind(sourceId, token).first<any>();
    if (!src) throw new HttpError(404, 'Source not found.', 'source_not_found');

    const ver = await env.DB.prepare(
      `SELECT * FROM source_versions WHERE id=? AND source=? AND project=?`
    ).bind(versionId, sourceId, token).first<any>();
    if (!ver) throw new HttpError(404, 'Version not found.', 'not_found');

    const body = await jsonObject<{
      text?: unknown;
      segments?: unknown;
      warnings?: unknown;
      meta?: unknown;
      extractor?: unknown;
      extractor_version?: unknown;
    }>(c.req);

    if (typeof body.text !== 'string') {
      throw new HttpError(422, 'Extracted text must be a string.', 'invalid_extraction', 'text');
    }
    if (body.text.length > 2_000_000) {
      throw new HttpError(422, 'Extracted text exceeds 2,000,000 character bound.', 'too_large', 'text');
    }
    if (!Array.isArray(body.segments)) {
      throw new HttpError(422, 'Segments must be an array.', 'invalid_extraction', 'segments');
    }
    if (body.segments.length > 5000) {
      throw new HttpError(422, 'Too many segments (max 5,000).', 'too_large', 'segments');
    }

    const text = body.text;
    const validatedSegments: ExtractedSegment[] = [];
    for (let i = 0; i < body.segments.length; i++) {
      const seg = body.segments[i] as Record<string, unknown>;
      if (!seg || typeof seg !== 'object') {
        throw new HttpError(422, `Invalid segment at index ${i}.`, 'invalid_extraction', 'segments');
      }
      const start = seg.start;
      const end = seg.end;
      const segText = seg.text;
      const kind = typeof seg.kind === 'string' && seg.kind.length <= 40 ? seg.kind : 'paragraph';
      if (
        typeof start !== 'number' || typeof end !== 'number' ||
        !Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end <= start || end > text.length
      ) {
        throw new HttpError(422, `Segment ${i} has out-of-bounds offsets.`, 'invalid_offsets', 'segments');
      }
      if (typeof segText !== 'string' || text.slice(start, end) !== segText) {
        throw new HttpError(422, `Segment ${i} text does not match extracted text at [${start}, ${end}).`, 'segment_mismatch', 'segments');
      }
      const locator = seg.locator && typeof seg.locator === 'object' && !Array.isArray(seg.locator)
        ? (seg.locator as Record<string, unknown>)
        : {};
      validatedSegments.push({
        ordinal: i,
        kind,
        text: segText,
        start,
        end,
        locator,
      });
    }

    const warnings = Array.isArray(body.warnings)
      ? body.warnings.filter((w): w is string => typeof w === 'string').slice(0, 50)
      : [];
    const rawMeta = body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)
      ? (body.meta as Record<string, unknown>)
      : {};
    const safeMeta: Record<string, unknown> = {
      ...(typeof rawMeta.pages === 'number' ? { pages: rawMeta.pages } : {}),
      ...(Array.isArray(rawMeta.sheets) ? { sheets: rawMeta.sheets.slice(0, 100) } : {}),
      provenance: 'client_extracted',
      verified: false,
      client_note: 'Extracted in the browser and validated for structure and offsets; not independently re-parsed on the server.',
    };

    const status: 'ok' | 'empty' | 'warning' = !text.trim()
      ? 'empty'
      : warnings.length > 0
      ? 'warning'
      : 'ok';

    const {view:extractionView,stmts} = prepareExtraction(env.DB, token, sourceId, versionId, {
      status,
      extractor: typeof body.extractor === 'string' && body.extractor.slice(0, 64) ? body.extractor.slice(0, 64) : 'browser-worker',
      extractor_version: typeof body.extractor_version === 'string' && body.extractor_version.slice(0, 32) ? body.extractor_version.slice(0, 32) : 'client-1.0',
      text,
      segments: validatedSegments,
      warnings,
      meta: safeMeta,
    });
    await commitExtraction(env.DB,c.get('mutationActor'),token,sourceId,versionId,ver.status,'source.extracted',stmts);

    const updatedVer = await env.DB.prepare(`SELECT * FROM source_versions WHERE id=?`).bind(versionId).first<any>();
    return c.json({
      source: { id: src.id, label: src.label },
      version: await buildVersionView(env.DB, updatedVer),
      extraction: extractionView,
    }, 201);
  });

  // GET /api/v1/projects/:token/sources
  app.get('/api/v1/projects/:token/sources', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const limit = Math.min(200, Math.max(1, parseInt(c.req.query('limit') ?? '50', 10) || 50));
    const offset = Math.max(0, parseInt(c.req.query('offset') ?? '0', 10) || 0);

    const totalResult = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM sources WHERE project=? AND removed=0`
    ).bind(token).first<{ total: number }>();
    const total = totalResult?.total ?? 0;

    const rows = await env.DB.prepare(
      `SELECT * FROM sources WHERE project=? AND removed=0 ORDER BY created, id LIMIT ? OFFSET ?`
    ).bind(token, limit, offset).all<any>();

    const items: any[] = [];
    for (const row of rows.results ?? []) {
      const versions = await env.DB.prepare(
        `SELECT * FROM source_versions WHERE source=? ORDER BY version`
      ).bind(row.id).all<any>();
      const curRow = (versions.results ?? []).find((v) => v.id === row.current_version_id) ?? (versions.results ?? []).slice(-1)[0] ?? null;
      const current = curRow ? await buildVersionView(env.DB, curRow) : null;
      items.push({
        id: row.id,
        label: row.label,
        created: row.created,
        updated: row.updated,
        current_version_id: row.current_version_id,
        version_count: versions.results?.length ?? 0,
        current,
      });
    }

    return c.json({
      sources: items,
      total,
      limit,
      offset,
      formats: SOURCE_FORMATS,
      limits: { upload_bytes: MAX_UPLOAD_BYTES, project_quota_bytes: PROJECT_QUOTA_BYTES },
    });
  });

  // GET /api/v1/projects/:token/sources/:source_id
  app.get('/api/v1/projects/:token/sources/:source_id', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const row = await env.DB.prepare(
      `SELECT * FROM sources WHERE id=? AND project=? AND removed=0`
    ).bind(sourceId, token).first<any>();
    if (!row) throw new HttpError(404, 'Source not found.', 'source_not_found');

    const versions = await env.DB.prepare(
      `SELECT * FROM source_versions WHERE source=? ORDER BY version`
    ).bind(sourceId).all<any>();
    const versionViews = await Promise.all((versions.results ?? []).map((v) => buildVersionView(env.DB, v)));

    const evRows = await env.DB.prepare(
      `SELECT id, label, detail, at FROM source_events WHERE project=? AND source=? ORDER BY id DESC LIMIT 100`
    ).bind(token, sourceId).all<any>();
    const events = (evRows.results ?? []).map((e) => ({
      id: e.id,
      label: e.label,
      detail: safeJson(e.detail, {}),
      at: e.at,
    }));

    return c.json({
      source: {
        id: row.id,
        label: row.label,
        created: row.created,
        updated: row.updated,
        current_version_id: row.current_version_id,
        version_count: versionViews.length,
        current: versionViews.find((v) => v.id === row.current_version_id) ?? versionViews[versionViews.length - 1] ?? null,
      },
      versions: versionViews,
      events,
    });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions
  app.get('/api/v1/projects/:token/sources/:source_id/versions', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const src = await env.DB.prepare(
      `SELECT current_version_id FROM sources WHERE id=? AND project=? AND removed=0`
    ).bind(sourceId, token).first<{ current_version_id: string | null }>();
    if (!src) throw new HttpError(404, 'Source not found.', 'source_not_found');
    const versions = await env.DB.prepare(
      `SELECT * FROM source_versions WHERE source=? ORDER BY version`
    ).bind(sourceId).all<any>();
    const versionViews = await Promise.all((versions.results ?? []).map((v) => buildVersionView(env.DB, v)));
    return c.json({ versions: versionViews, current_version_id: src.current_version_id });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const version = await env.DB.prepare(
      `SELECT * FROM source_versions WHERE id=? AND source=? AND project=?`
    ).bind(versionId, sourceId, token).first<any>();
    if (!version) throw new HttpError(404, 'Version not found.');
    const vv = await buildVersionView(env.DB, version);
    const ext = vv.extraction as { id: string } | null;
    let segments = 0;
    let kinds: string[] = [];
    if (ext) {
      const cnt = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM source_segments WHERE extraction=?`).bind(ext.id).first<{ cnt: number }>();
      segments = cnt?.cnt ?? 0;
      const kRows = await env.DB.prepare(`SELECT DISTINCT kind FROM source_segments WHERE extraction=?`).bind(ext.id).all<{ kind: string }>();
      kinds = (kRows.results ?? []).map((r) => r.kind);
    }
    return c.json({ version: vv, segments, kinds });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id/segments
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id/segments', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const kind = c.req.query('kind') || null;
    const limit = Math.min(200, Math.max(1, parseInt(c.req.query('limit') ?? '100', 10) || 100));
    const offset = Math.max(0, parseInt(c.req.query('offset') ?? '0', 10) || 0);
    const pageRaw = c.req.query('page');
    const page = pageRaw ? parseInt(pageRaw, 10) : null;
    const sheet = c.req.query('sheet') || null;

    const extraction = await env.DB.prepare(
      `SELECT x.id FROM source_extractions x
       JOIN source_versions v ON v.id=x.version
       JOIN sources s ON s.id=v.source
       WHERE v.id=? AND v.source=? AND v.project=? AND s.project=?
         AND x.status IN ('ok','warning')
       ORDER BY x.created DESC, x.rowid DESC LIMIT 1`
    ).bind(versionId, sourceId, token, token).first<{ id: string }>();
    if (!extraction) {
      const version = await env.DB.prepare(
        `SELECT 1 FROM source_versions v JOIN sources s ON s.id=v.source
         WHERE v.id=? AND v.source=? AND v.project=? AND s.project=?`
      ).bind(versionId, sourceId, token, token).first();
      if (!version) throw new HttpError(404, 'Version not found.');
    }
    if (!extraction) throw new HttpError(409, 'This version has not been extracted successfully.', 'no_extraction');

    const clause = ['extraction=?'];
    const params: any[] = [extraction.id];
    if (kind) { clause.push('kind=?'); params.push(kind); }
    if (page !== null && Number.isFinite(page)) { clause.push(`json_extract(locator,'$.page')=?`); params.push(page); }
    if (sheet) { clause.push(`json_extract(locator,'$.sheet')=?`); params.push(sheet); }

    const rows = await env.DB.prepare(
      `SELECT * FROM source_segments WHERE ${clause.join(' AND ')} ORDER BY ordinal LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all<any>();
    const totalResult = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM source_segments WHERE ${clause.join(' AND ')}`
    ).bind(...params).first<{ total: number }>();
    const allTotalResult = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM source_segments WHERE extraction=?`
    ).bind(extraction.id).first<{ total: number }>();
    const kindRows = await env.DB.prepare(
      `SELECT DISTINCT kind FROM source_segments WHERE extraction=?`
    ).bind(extraction.id).all<{ kind: string }>();

    const segments = (rows.results ?? []).map((s) => ({ ...s, locator: safeJson(s.locator, {}) }));
    return c.json({
      extraction: extraction.id,
      kind,
      page,
      sheet,
      segments,
      total: totalResult?.total ?? 0,
      all_total: allTotalResult?.total ?? 0,
      limit,
      offset,
      kinds: (kindRows.results ?? []).map((r) => r.kind),
    });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const extractions = await env.DB.prepare(
      `SELECT x.* FROM source_extractions x
       JOIN source_versions v ON v.id=x.version
       JOIN sources s ON s.id=v.source
       WHERE v.id=? AND v.source=? AND v.project=? AND s.project=?
       ORDER BY x.created DESC, x.rowid DESC`
    ).bind(versionId, sourceId, token, token).all<any>();
    const version = await env.DB.prepare(
      `SELECT 1 FROM source_versions v JOIN sources s ON s.id=v.source
       WHERE v.id=? AND v.source=? AND v.project=? AND s.project=?`
    ).bind(versionId, sourceId, token, token).first();
    if (!version) throw new HttpError(404, 'Version not found.');
    const attempts = (extractions.results ?? []).map((e) => ({
      id: e.id,
      version: e.version,
      status: e.status,
      extractor: e.extractor,
      extractor_version: e.extractor_version,
      char_count: e.char_count,
      warnings: safeJson(e.warnings, []),
      meta: safeJson(e.meta, {}),
      created: e.created,
    }));
    const preferred = attempts.find((a) => a.status === 'ok' || a.status === 'warning')?.id ?? null;
    return c.json({ version: versionId, preferred, attempts });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const extractionId = c.req.param('extraction_id');
    const extraction = await env.DB.prepare(
      `SELECT x.* FROM source_extractions x JOIN source_versions v ON v.id=x.version JOIN sources s ON s.id=v.source WHERE x.id=? AND v.id=? AND v.source=? AND s.project=?`
    ).bind(extractionId, versionId, sourceId, token).first<any>();
    if (!extraction) throw new HttpError(404, 'Extraction not found.');
    const cnt = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM source_segments WHERE extraction=?`).bind(extractionId).first<{ cnt: number }>();
    const kRows = await env.DB.prepare(`SELECT DISTINCT kind FROM source_segments WHERE extraction=?`).bind(extractionId).all<{ kind: string }>();
    const pref = await env.DB.prepare(`SELECT id FROM source_extractions WHERE version=? AND status IN ('ok','warning') ORDER BY created DESC, rowid DESC LIMIT 1`).bind(versionId).first<{ id: string }>();
    return c.json({
      id: extraction.id,
      version: extraction.version,
      status: extraction.status,
      extractor: extraction.extractor,
      extractor_version: extraction.extractor_version,
      char_count: extraction.char_count,
      warnings: safeJson(extraction.warnings, []),
      meta: safeJson(extraction.meta, {}),
      created: extraction.created,
      segments: cnt?.cnt ?? 0,
      kinds: (kRows.results ?? []).map((r) => r.kind),
      preferred: pref?.id === extraction.id,
    });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id/segments
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id/segments', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const extractionId = c.req.param('extraction_id');
    const kind = c.req.query('kind') || null;
    const limit = Math.min(200, Math.max(1, parseInt(c.req.query('limit') ?? '100', 10) || 100));
    const offset = Math.max(0, parseInt(c.req.query('offset') ?? '0', 10) || 0);
    const extraction = await env.DB.prepare(
      `SELECT x.* FROM source_extractions x
       JOIN source_versions v ON v.id=x.version
       JOIN sources s ON s.id=v.source
       WHERE x.id=? AND v.id=? AND v.source=? AND v.project=? AND s.project=?`
    ).bind(extractionId, versionId, sourceId, token, token).first();
    if (!extraction) throw new HttpError(404, 'Extraction not found.');
    const clause = ['extraction=?'];
    const params: any[] = [extractionId];
    if (kind) { clause.push('kind=?'); params.push(kind); }
    const rows = await env.DB.prepare(
      `SELECT * FROM source_segments WHERE ${clause.join(' AND ')} ORDER BY ordinal LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all<any>();
    const totalResult = await env.DB.prepare(`SELECT COUNT(*) AS total FROM source_segments WHERE ${clause.join(' AND ')}`).bind(...params).first<{ total: number }>();
    const allTotalResult = await env.DB.prepare(`SELECT COUNT(*) AS total FROM source_segments WHERE extraction=?`).bind(extractionId).first<{ total: number }>();
    const kindRows = await env.DB.prepare(`SELECT DISTINCT kind FROM source_segments WHERE extraction=?`).bind(extractionId).all<{ kind: string }>();
    const segments = (rows.results ?? []).map((s) => ({ ...s, locator: safeJson(s.locator, {}) }));
    return c.json({
      extraction: extractionId,
      kind,
      page: null,
      sheet: null,
      segments,
      total: totalResult?.total ?? 0,
      all_total: allTotalResult?.total ?? 0,
      limit,
      offset,
      kinds: (kindRows.results ?? []).map((r) => r.kind),
    });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id/text
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id/text', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const extractionId = c.req.param('extraction_id');
    const extraction = await env.DB.prepare(
      `SELECT x.* FROM source_extractions x
       JOIN source_versions v ON v.id=x.version
       JOIN sources s ON s.id=v.source
       WHERE x.id=? AND v.id=? AND v.source=? AND v.project=? AND s.project=?`
    ).bind(extractionId, versionId, sourceId, token, token).first<any>();
    if (!extraction) throw new HttpError(404, 'Extraction not found.');
    return c.json({
      extraction: extractionId,
      status: extraction.status,
      text: extraction.text,
      char_count: extraction.char_count,
      warnings: safeJson(extraction.warnings, []),
      meta: safeJson(extraction.meta, {}),
    });
  });

  // GET /api/v1/projects/:token/sources/:source_id/versions/:version_id/text
  app.get('/api/v1/projects/:token/sources/:source_id/versions/:version_id/text', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const extraction = await env.DB.prepare(
      `SELECT x.* FROM source_extractions x
       JOIN source_versions v ON v.id=x.version
       JOIN sources s ON s.id=v.source
       WHERE v.id=? AND v.source=? AND v.project=? AND s.project=?
         AND x.status IN ('ok','warning')
       ORDER BY x.created DESC, x.rowid DESC LIMIT 1`
    ).bind(versionId, sourceId, token, token).first<any>();
    if (!extraction) {
      const version = await env.DB.prepare(
        `SELECT 1 FROM source_versions v JOIN sources s ON s.id=v.source
         WHERE v.id=? AND v.source=? AND v.project=? AND s.project=?`
      ).bind(versionId, sourceId, token, token).first();
      if (!version) throw new HttpError(404, 'Version not found.');
    }
    if (!extraction) throw new HttpError(409, 'This version has not been extracted successfully.', 'no_extraction');
    return c.json({
      extraction: extraction.id,
      status: extraction.status,
      text: extraction.text,
      char_count: extraction.char_count,
      warnings: safeJson(extraction.warnings, []),
      meta: safeJson(extraction.meta, {}),
    });
  });

  // POST /api/v1/projects/:token/sources/:source_id/versions/:version_id/retry
  app.post('/api/v1/projects/:token/sources/:source_id/versions/:version_id/retry', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'source.upload');
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const versionId = c.req.param('version_id');
    const version = await env.DB.prepare(
      `SELECT * FROM source_versions WHERE id=? AND source=? AND project=?`
    ).bind(versionId, sourceId, token).first<any>();
    if (!version) throw new HttpError(404, 'Version not found.');
    if (!['failed', 'extracted', 'validated', 'uploaded'].includes(String(version.status))) {
      throw new HttpError(409, `A version in state '${version.status}' cannot be reprocessed.`, 'not_retryable');
    }

    const storedKey = version.stored_key as string;
    if (!(await documentExists(env.DB, storedKey))) throw new HttpError(410, 'File missing.', 'file_missing');
    const data = await getDocument(env.DB, storedKey);
    const sha256 = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
      (b) => b.toString(16).padStart(2, '0')
    ).join('');
    if (sha256 !== version.sha256) throw new HttpError(500, 'Checksum mismatch.', 'checksum_mismatch');

    const now = nowIso();
    const retry = [env.DB.prepare(
      `INSERT INTO source_events(project,source,version,label,detail,at) VALUES(?,?,?,?,?,?)`
    ).bind(token,sourceId,versionId,'extraction_retried',JSON.stringify({ext:version.ext}),now)];
    if (SERVER_EXTRACTABLE.has(String(version.ext).toLowerCase())) {
      const extracted = extractTextOrCsv(data, String(version.ext).toLowerCase());
      retry.push(...prepareExtraction(env.DB, token, sourceId, versionId, extracted).stmts);
    } else {
      retry.push(env.DB.prepare(`UPDATE source_versions SET status='uploaded' WHERE id=?`).bind(versionId));
    }
    await commitExtraction(env.DB,c.get('mutationActor'),token,sourceId,versionId,version.status,'source.retry',retry);

    const src = await env.DB.prepare(`SELECT * FROM sources WHERE id=?`).bind(sourceId).first<any>();
    const updatedVer = await env.DB.prepare(`SELECT * FROM source_versions WHERE id=?`).bind(versionId).first<any>();
    const vv = await buildVersionView(env.DB, updatedVer);
    return c.json({
      source: src ? { id: src.id, label: src.label, current: vv } : null,
      version: vv,
    });
  });

  // POST /api/v1/projects/:token/sources/:source_id/remove
  app.post('/api/v1/projects/:token/sources/:source_id/remove', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'source.archive');
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const body = await jsonObject<{ revision: number }>(c.req);
    const item = await loadProject(env.DB, token);
    if (body.revision !== item.revision) {
      throw new HttpError(409, 'This project changed since you loaded it. Reload before removing a source.', 'stale_revision');
    }
    const row = await env.DB.prepare(`SELECT * FROM sources WHERE id=? AND project=? AND removed=0`).bind(sourceId, token).first<any>();
    if (!row) throw new HttpError(404, 'Source not found.', 'source_not_found');
    const now = nowIso();
    const archiveAuth = authorizationGuard(token, c.get('mutationActor' as never) as any, 'source.archive');
    await atomicMutation(env.DB,
      `SELECT 1 FROM sources WHERE id=? AND project=? AND removed=0 AND EXISTS (${archiveAuth.sql})
       AND EXISTS(SELECT 1 FROM projects WHERE token=? AND revision=?)`,
      [sourceId, token, ...archiveAuth.values,token,body.revision],
      [
        auditStatement(env.DB,{organizationId:item.organization_id!,projectId:token,actorId:c.get('user')?.id??null},'source.archived',{type:'source',id:sourceId},{source_id:sourceId}),
        env.DB.prepare(`UPDATE sources SET removed=1, updated=? WHERE id=? AND project=? AND removed=0`).bind(now, sourceId, token),
        env.DB.prepare(`INSERT INTO source_events(project,source,label,detail,at) VALUES(?,?,?,?,?)`).bind(token, sourceId, 'source_removed', JSON.stringify({ label: row.label }), now),
        env.DB.prepare(`INSERT INTO events(project,label,at,before,after) VALUES(?,?,?,?,?)`).bind(token, `Source removed: ${row.label}`, now, '', row.label),
      ]
    );
    return c.json({ removed: sourceId, label: row.label, note: 'The document and its versions are kept so existing citations stay resolvable.' });
  });

  // POST /api/v1/projects/:token/sources/:source_id/evidence
  app.post('/api/v1/projects/:token/sources/:source_id/evidence', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'citation.create');
    const env = c.env;
    const token = c.req.param('token');
    const sourceId = c.req.param('source_id');
    const body = await jsonObject<{
      version_id: string;
      quote: string;
      start?: number;
      end?: number;
      segment_id?: string;
      extraction_id?: string;
    }>(c.req);

    if (typeof body.version_id !== 'string' || body.version_id.length > 80 ||
        (body.extraction_id !== undefined && (typeof body.extraction_id !== 'string' || body.extraction_id.length > 80)) ||
        (body.segment_id !== undefined && (typeof body.segment_id !== 'string' || body.segment_id.length > 80))) {
      throw new HttpError(422, 'Choose a valid source version and extraction.');
    }

    const src = await env.DB.prepare(`SELECT * FROM sources WHERE id=? AND project=?`).bind(sourceId, token).first<any>();
    if (!src) throw new HttpError(404, 'Source not found.');

    const version = await env.DB.prepare(
      `SELECT * FROM source_versions WHERE id=? AND source=? AND project=?`
    ).bind(body.version_id, sourceId, token).first<any>();
    if (!version) throw new HttpError(404, 'Version not found.');

    const extraction = body.extraction_id
      ? await env.DB.prepare(`SELECT * FROM source_extractions WHERE id=? AND version=? AND status IN ('ok','warning')`).bind(body.extraction_id, body.version_id).first<any>()
      : await env.DB.prepare(`SELECT * FROM source_extractions WHERE version=? AND status IN ('ok','warning') ORDER BY created DESC, rowid DESC LIMIT 1`).bind(body.version_id).first<any>();
    if (!extraction) throw new HttpError(409, 'This version has no usable extraction to cite.', 'no_extraction');

    const text = extraction.text as string;
    if (typeof body.quote !== 'string') throw new HttpError(422, 'Enter a quote from the source.', 'quote');
    const quote = body.quote.trim();
    if (!quote || quote.length > 10000) throw new HttpError(422, 'Enter a quote of up to 10,000 characters.', 'quote');

    let start = body.start;
    let end = body.end;
    let segRow: any = null;

    if (body.segment_id) {
      segRow = await env.DB.prepare(`SELECT * FROM source_segments WHERE id=? AND extraction=?`).bind(body.segment_id, extraction.id).first<any>();
      if (!segRow) throw new HttpError(404, 'Segment not found.');
      if (start === undefined || end === undefined) {
        const idx = (segRow.text as string).indexOf(quote);
        if (idx === -1) throw new HttpError(422, 'The quoted text was not found in the selected segment.', 'segment_mismatch', 'quote');
        start = (segRow.start as number) + idx;
        end = start + quote.length;
      }
      if (start !== undefined && (start < Number(segRow.start) || end! > Number(segRow.end))) {
        throw new HttpError(422, 'The quoted text falls outside the selected segment.', 'segment_mismatch', 'quote');
      }
    } else if (start === undefined || end === undefined) {
      const idx = text.indexOf(quote);
      if (idx === -1) throw new HttpError(422, 'The quoted text was not found in this extraction.', 'quote', 'quote');
      start = idx;
      end = idx + quote.length;
    }

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || start >= end || text.slice(start, end) !== quote) {
      throw new HttpError(422, 'The quoted text does not match the extraction at the given offsets.', 'quote', 'quote');
    }

    // Count occurrences (bounded)
    let occurrences = 0;
    let pos = text.indexOf(quote);
    while (pos !== -1 && occurrences < 100) {
      occurrences++;
      pos = text.indexOf(quote, pos + 1);
    }

    return c.json({
      evidence: {
        source: sourceId,
        version: body.version_id,
        extraction: extraction.id,
        segment: segRow?.id ?? body.segment_id ?? null,
        kind: segRow?.kind ?? null,
        quote: text.slice(start, end),
        start,
        end,
        locator: segRow ? safeJson(segRow.locator, {}) : {},
        occurrences,
        label: src.label,
        filename: version.filename,
        version_number: version.version,
        excerpt: text.slice(Math.max(0, start - 60), Math.min(text.length, end + 60)),
      },
    });
  });
}
