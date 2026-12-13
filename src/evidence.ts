import { D1Database } from '@cloudflare/workers-types';

export interface DocumentEvidenceRef {
  source: string;
  version: string;
  extraction: string;
  segment?: string | null;
  quote: string;
  start: number;
  end: number;
}

export interface ResolvedDocumentEvidence {
  source: string;
  label: string;
  removed: number;
  version: string;
  version_number: number;
  filename: string;
  extraction: string;
  text: string;
  extraction_meta: string;
  segment: string | null;
  segment_kind: string | null;
  segment_start: number | null;
  segment_end: number | null;
  locator: string | null;
}

export async function resolveDocumentEvidence(
  db: D1Database,
  project: string,
  ref: DocumentEvidenceRef,
  options: { allowRemoved?: boolean } = {}
): Promise<ResolvedDocumentEvidence | null> {
  if (!ref.source || !ref.version || !ref.extraction || typeof ref.quote !== 'string' ||
      !ref.quote || ref.quote.length > 10000 || !Number.isSafeInteger(ref.start) ||
      !Number.isSafeInteger(ref.end) || ref.start < 0 || ref.end <= ref.start ||
      ref.end - ref.start !== ref.quote.length) return null;
  const segmentId = ref.segment ?? null;
  const row = await db.prepare(`
    SELECT s.id AS source, s.label, s.removed,
      v.id AS version, v.version AS version_number, v.filename,
      e.id AS extraction, e.text, e.meta AS extraction_meta,
      g.id AS segment, g.kind AS segment_kind, g.start AS segment_start,
      g.end AS segment_end, g.locator
    FROM sources s
    JOIN source_versions v ON v.source=s.id AND v.project=s.project
    JOIN source_extractions e ON e.version=v.id
    LEFT JOIN source_segments g ON g.id=? AND g.extraction=e.id
    WHERE s.project=? AND s.id=? AND v.id=? AND e.id=?
      AND e.status IN ('ok','warning') AND (?=1 OR s.removed=0)
  `).bind(segmentId, project, ref.source, ref.version, ref.extraction, options.allowRemoved ? 1 : 0)
    .first<ResolvedDocumentEvidence>();
  if (!row || (segmentId && row.segment !== segmentId)) return null;
  if (ref.end > row.text.length || row.text.slice(ref.start, ref.end) !== ref.quote) return null;
  if (segmentId && (row.segment_start === null || row.segment_end === null ||
      ref.start < row.segment_start || ref.end > row.segment_end)) return null;
  return row;
}
