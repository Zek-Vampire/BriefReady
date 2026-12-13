import type { D1Database } from '@cloudflare/workers-types';
import type { Row } from '../types';
import { sha256Hex } from '../crypto';
import { resolveDocumentEvidence, type DocumentEvidenceRef } from '../evidence';
import { spans } from '../services';
import type { SemanticCoverage, Statement } from './contracts';
import { MAX_EMBEDDING_TEXT_BYTES } from './embeddings';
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
  let invalidEvidence = 0;
  const sourceText = String(item.source || '');
  for (const span of spans(sourceText)) {
    raw.push({ text: span.quote, ref: { source: 'original', quote: span.quote, start: span.start, end: span.end } });
  }

  const rows = (item.rows ?? []) as Row[];
  for (const row of rows) {
    const evidence = String(row.evidence || '');
    if (evidence.trim()) {
      const refs = (row.refs ?? []).filter((candidate) => candidate.quote === evidence);
      let accepted: Statement['ref'] | undefined;
      for (const ref of refs) {
        if (ref.source === 'original' && Number.isSafeInteger(ref.start) && Number.isSafeInteger(ref.end) &&
            ref.start >= 0 && ref.end - ref.start === evidence.length && sourceText.slice(ref.start, ref.end) === evidence) {
          accepted = { source: 'original', quote: evidence, start: ref.start, end: ref.end };
          break;
        }
        if (ref.source !== 'original' && ref.version && ref.extraction) {
          const resolved = await resolveDocumentEvidence(db, item.token, ref as DocumentEvidenceRef);
          if (resolved) {
            accepted = { source: ref.source, quote: evidence, start: ref.start, end: ref.end,
              version: ref.version, extraction: ref.extraction, ...(ref.segment !== undefined ? { segment: ref.segment } : {}) };
            break;
          }
        }
      }
      if (accepted) raw.push({ text: evidence, requirement: row.id, ref: accepted, ...contextOf(evidence, row) });
      else invalidEvidence += 1;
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
      if (ref && typeof ref.source === 'string' && Number.isSafeInteger(ref.start) && Number.isSafeInteger(ref.end) &&
          ref.start >= 0 && ref.end - ref.start === text.length) {
        raw.push({ text, requirement: typeof entry.related === 'string' ? entry.related : undefined, ref: { source: ref.source, quote: text, start: ref.start, end: ref.end } });
      } else if (!ref) raw.push({ text, requirement: typeof entry.related === 'string' ? entry.related : undefined, ref: { source: `record:${entry.id}`, quote: text, start: 0, end: text.length } });
      else invalidEvidence += 1;
  }

  // Only current, usable, server/client provenance-preserving segments within this project.
  const segmentResult = await db.prepare(
    `SELECT s.id, s.text, s.start, s.end, x.id AS extraction, x.text AS extraction_text, v.id AS version, src.id AS source
     FROM source_segments s
     JOIN source_extractions x ON x.id=s.extraction AND x.status IN ('ok','warning')
     JOIN source_versions v ON v.id=x.version AND v.status='extracted'
     JOIN sources src ON src.id=v.source AND src.project=v.project AND src.removed=0 AND src.current_version_id=v.id
     WHERE src.project=? AND x.id=(SELECT x2.id FROM source_extractions x2 WHERE x2.version=v.id ORDER BY x2.created DESC,x2.id DESC LIMIT 1)
     ORDER BY src.id, v.version, s.ordinal LIMIT 1000`
  ).bind(item.token).all<any>();
  for (const segment of segmentResult.results ?? []) {
    const text = String(segment.text || '');
    if (!text.trim()) continue;
    if (Number.isSafeInteger(segment.start) && Number.isSafeInteger(segment.end) && segment.end - segment.start === text.length && segment.extraction_text.slice(segment.start, segment.end) === text) {
      raw.push({ text, ref: { source: segment.source, version: segment.version, extraction: segment.extraction, segment: segment.id, quote: text, start: segment.start, end: segment.end } });
    } else invalidEvidence += 1;
  }

  const unique = new Map<string, RawStatement>();
  let overlengthOmitted = 0;
  for (const statement of raw) {
    if (!statement.text.trim()) continue;
    if (new TextEncoder().encode(statement.text).byteLength > MAX_EMBEDDING_TEXT_BYTES) {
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
      ...(invalidEvidence ? [`${invalidEvidence} invalid evidence references were excluded.`] : []),
      ...(overlengthOmitted ? [overlengthOmitted + ' overlength statements were excluded rather than truncated (maximum ' + MAX_EMBEDDING_TEXT_BYTES + ' UTF-8 bytes).'] : []),
    ] },
  };
}
