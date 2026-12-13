import type { D1Database } from '@cloudflare/workers-types';
import type { Row } from '../types';
import { sha256Hex } from '../crypto';
import { spans } from '../services';
import type { SemanticCoverage, Statement } from './contracts';
import { MAX_EMBEDDING_TEXT_CHARS } from './embeddings';
import { MAX_STATEMENTS } from './retrieval';

interface RawStatement {
  text: string;
  requirement?: string;
  ref: Statement['ref'];
  actor?: string;
  phase?: string;
  modality?: string;
  conditions?: string[];
}

function contextOf(text: string, row?: Row) {
  const modality = /\b(must|shall|required|will)\b/i.test(text) ? 'obligation'
    : /\b(may|might|could|optional)\b/i.test(text) ? 'optional'
      : /\b(should|recommend)\b/i.test(text) ? 'recommendation' : 'unspecified';
  const conditions = [...text.matchAll(/\b(?:if|unless|only when|provided that)\b[^,.;]*/gi)].map((match) => match[0].trim());
  return { actor: row?.owner || undefined, phase: row?.phase || undefined, modality, conditions };
}

export async function collectStatements(item: any, db: D1Database): Promise<{ statements: Statement[]; coverage: SemanticCoverage }> {
  const raw: RawStatement[] = [];
  for (const span of spans(String(item.source || ''))) {
    raw.push({ text: span.quote, ref: { source: 'original', quote: span.quote, start: span.start, end: span.end } });
  }

  const rows = (item.rows ?? []) as Row[];
  for (const row of rows) {
    const evidence = String(row.evidence || '').trim();
    if (evidence) {
      const ref = row.refs?.find((candidate) => candidate.quote === evidence);
      raw.push({ text: evidence, requirement: row.id, ref: {
        source: ref?.source ?? 'original', quote: evidence, start: ref?.start ?? Math.max(0, String(item.source || '').indexOf(evidence)), end: ref?.end ?? Math.max(0, String(item.source || '').indexOf(evidence)) + evidence.length,
        ...(ref?.version ? { version: ref.version } : {}), ...(ref?.extraction ? { extraction: ref.extraction } : {}), ...(ref?.segment !== undefined ? { segment: ref.segment } : {}),
      }, ...contextOf(evidence, row) });
    }
    const answer = String(row.answer || '').trim();
    if (answer && row.lifecycle === 'Confirmed') {
      raw.push({ text: answer, requirement: row.id, ref: { source: `requirement:${row.id}`, quote: answer, start: 0, end: answer.length }, ...contextOf(answer, row) });
    }
  }

  for (const entry of item.records ?? []) {
    if (!['Client response', 'Response'].includes(String(entry.kind))) continue;
    const text = String(entry.title || entry.body?.text || '').trim();
    if (!text) continue;
    const ref = entry.reference;
    raw.push({ text, requirement: typeof entry.related === 'string' ? entry.related : undefined, ref: {
      source: ref?.source || `record:${entry.id}`, quote: text, start: Number.isSafeInteger(ref?.start) ? ref.start : 0, end: Number.isSafeInteger(ref?.end) ? ref.end : text.length,
    } });
  }

  // Only current, usable, server/client provenance-preserving segments within this project.
  const segmentResult = await db.prepare(
    `SELECT s.id, s.text, s.start, s.end, x.id AS extraction, v.id AS version, src.id AS source
     FROM source_segments s
     JOIN source_extractions x ON x.id=s.extraction AND x.status IN ('ok','warning')
     JOIN source_versions v ON v.id=x.version AND v.status='extracted'
     JOIN sources src ON src.id=v.source AND src.project=v.project AND src.removed=0 AND src.current_version_id=v.id
     WHERE src.project=? ORDER BY src.id, v.version, s.ordinal LIMIT 1000`
  ).bind(item.token).all<any>();
  for (const segment of segmentResult.results ?? []) {
    const text = String(segment.text || '').trim();
    if (!text) continue;
    raw.push({ text, ref: { source: segment.source, version: segment.version, extraction: segment.extraction, segment: segment.id, quote: text, start: segment.start, end: segment.end } });
  }

  const unique = new Map<string, RawStatement>();
  let overlengthOmitted = 0;
  for (const statement of raw) {
    if (!statement.text.trim()) continue;
    if (statement.text.length > MAX_EMBEDDING_TEXT_CHARS) {
      overlengthOmitted += 1;
      continue;
    }
    const key = `${statement.ref.source}\u0000${statement.ref.version ?? ''}\u0000${statement.ref.extraction ?? ''}\u0000${statement.ref.segment ?? ''}\u0000${statement.ref.start}\u0000${statement.ref.end}\u0000${statement.text}`;
    if (!unique.has(key)) unique.set(key, statement);
  }
  const values = [...unique.values()];
  const omitted = Math.max(0, values.length - MAX_STATEMENTS) + overlengthOmitted;
  const statements: Statement[] = [];
  for (const statement of values.slice(0, MAX_STATEMENTS)) {
    const contentHash = await sha256Hex(statement.text);
    const id = await sha256Hex(`${item.token}\u0000${statement.ref.source}\u0000${statement.ref.version ?? ''}\u0000${statement.ref.extraction ?? ''}\u0000${statement.ref.segment ?? ''}\u0000${statement.ref.start}\u0000${statement.ref.end}\u0000${contentHash}`);
    statements.push({ id, project: item.token, contentHash, ...statement });
  }
  return {
    statements,
    coverage: { statements: statements.length, omitted, candidates: 0, classified: 0, remaining: 0, warnings: [
      ...(omitted ? [`${omitted} statements omitted by the ${MAX_STATEMENTS}-statement run cap.`] : []),
      ...(segmentResult.results?.length === 1000 ? ['Source segment collection reached its 1,000-segment read cap.'] : []),
      ...(raw.some((statement) => statement.text.length > MAX_EMBEDDING_TEXT_CHARS) ? ['Some overlength statements were excluded rather than truncated.'] : []),
    ] },
  };
}
