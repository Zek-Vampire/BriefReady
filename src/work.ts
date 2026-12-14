// Legacy workspace projection, decision approval, and /work/{action} commands.
// Mirrors Siddharth/api.py (workspace, approve) and Siddharth/review.py (command, history, version).

import { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { Env, Entry, PHASES, Ref, Row, STATES } from './types';
import {
  HttpError, GroqProviderError,
  assess, groqComplete, intent, loadProject, saveProject, spans,
  SPECS, findConflicts, unresolvedPlaceholders,
} from './services';
import { requireCap } from './services';
import { uid, nowIso } from './crypto';
import { safeJson } from './util';
import { authorizationGuard, MutationActor } from './mutation-auth';

const WORK_KINDS = new Set([
  'Assumption', 'Exclusion', 'Constraint', 'Deliverable', 'Responsibility',
  'Milestone', 'Criterion', 'Asset', 'Integration', 'Conflict', 'Response', 'AI suggestion',
]);

const REVIEW_STATES = new Set(['Proposed', 'Confirmed', 'Rejected', 'Deferred']);

const FIELD_NAMES = new Set([
  'related', 'reason', 'owner', 'evidence', 'state', 'phase', 'parent', 'position',
  'implement', 'supply', 'review', 'approve', 'format', 'notes', 'access',
  'purpose', 'function', 'description', 'deliverable', 'date', 'target', 'resolution', 'category',
]);

const ASSET_ACCESS = new Set(['Not requested', 'Awaiting client', 'Received', 'Under review', 'Approved', 'Not required']);
const INTEGRATION_ACCESS = new Set(['Unverified', 'Awaiting access', 'Ready', 'Not required']);

export function applies(row: any, byId: Map<string, any>): boolean {
  let current: any = row;
  const seen = new Set<string>();
  while (current?.parent) {
    if (seen.has(current.parent)) return false;
    seen.add(current.parent);
    const parent = byId.get(current.parent);
    if (!parent) return false;
    if (parent.lifecycle !== 'Confirmed') return false;
    if (['Future phase', 'Deferred'].includes(parent.phase)) return false;
    if (parent.mergedInto) return false;
    if (parent.id === 'accounts') {
      const enabled =
        parent.answer === (parent.choices?.[0] ?? '') ||
        (parent.origin === 'Confirmed by client' &&
          intent(parent.answer || '') === 'Requested' &&
          !/guest/i.test(parent.answer || ''));
      if (!enabled) return false;
    } else if (parent.intent === 'Excluded' || intent(parent.answer || '') === 'Excluded') {
      return false;
    }
    current = parent;
  }
  return true;
}

export function workspaceProjection(item: any): Record<string, unknown> {
  const rows = (item.rows ?? []) as Row[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const active = rows.filter((r) => applies(r, byId) && !r.mergedInto);
  const unresolved = active.filter(
    (r) =>
      !['Confirmed', 'Rejected', 'Not applicable', 'Deferred'].includes(r.lifecycle) &&
      !['Future phase', 'Deferred'].includes(r.phase)
  );
  const order: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
  const ranked = [...unresolved].sort(
    (a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || Number(!!b.evidence) - Number(!!a.evidence)
  );
  // Count every non-merged project decision, including decisions gated by an
  // unresolved parent. Otherwise one approved top-level decision can display
  // 100% while the rest of the project's decision tree is still open.
  const decisions = rows.filter((r) => !r.mergedInto);
  const readiness = decisions.length
    ? Math.round((100 * decisions.filter((r) => r.lifecycle === 'Confirmed').length) / decisions.length)
    : 0;

  return {
    token: item.token,
    organization_id: item.organization_id ?? null,
    name: item.name,
    project_type: item.project_type,
    source: item.source,
    use_groq: item.use_groq,
    draft: item.draft,
    revision: item.revision,
    updated: item.updated,
    rows: active,
    allRows: rows,
    records: item.records ?? [],
    transcript: item.transcript ?? [],
    queue: ranked.map((r) => r.id),
    readiness,
  };
}

export function syncRowStatus(row: Row): void {
  if (row.lifecycle === 'Confirmed' && (row.answer || '').trim()) {
    row.status = 'confirmed';
  } else if (row.refs && row.refs.length > 0) {
    row.status = 'unclear';
  } else {
    row.status = 'missing';
  }
}

export function validateAnswer(row: Row, answer: string): string {
  const trimmed = (answer || '').trim();
  if (!trimmed || trimmed.length > 1000) {
    throw new HttpError(422, 'Enter an answer of up to 1,000 characters.');
  }
  if (row.id === 'accounts' && Array.isArray(row.choices) && row.choices.length > 0) {
    if (!row.choices.includes(trimmed) && !/guest|account/i.test(trimmed)) {
      throw new HttpError(422, 'Choose one of the account options.');
    }
  }
  const unresolved = unresolvedPlaceholders(trimmed);
  if (unresolved.length > 0) {
    throw new HttpError(422, `Replace placeholder(s) before confirming: ${unresolved.slice(0, 3).join(', ')}`);
  }
  return trimmed;
}

export function approveRow(
  row: Row,
  answer: string,
  owner: string,
  origin: string,
  role: string
): void {
  requireCap(role, 'requirement.approve');
  const clean = validateAnswer(row, answer);
  row.answer = clean;
  row.owner = (owner || '').trim();
  row.origin = origin || 'Human approval';
  row.decisionOrigin = row.decisionOrigin || 'Human approval';
  row.intent = intent(clean);
  row.lifecycle = 'Confirmed';
  if (!row.phase || row.phase === 'Unscheduled') {
    row.phase = 'Initial release';
  }
  syncRowStatus(row);
}

function must(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new HttpError(422, msg);
}

function lookup<T extends { id: string }>(entries: T[], key: string): T {
  const found = entries.find((e) => e.id === key);
  if (!found) throw new HttpError(404, 'This record no longer exists.');
  return found;
}

function restoredRows(rows: Row[], records: Entry[]): number {
  let reset = 0;
  for (const row of rows) {
    if (row.lifecycle === 'Confirmed') {
      row.lifecycle = 'Unreviewed';
      row.decisionOrigin = 'Restored snapshot; re-approval required';
      syncRowStatus(row);
      reset++;
    }
  }
  for (const rec of records) {
    if ((rec.kind === 'Criterion' || rec.kind === 'Response') && rec.state === 'Confirmed') {
      rec.state = 'Proposed';
      rec.notes = 'Restored from a snapshot; confirm this decision again.';
    }
  }
  return reset;
}

function matchTargetRow(quote: string, rows: Row[]): string {
  const rowIds = new Set(rows.map((r) => r.id));
  const priorityRules: Array<[RegExp, string]> = [
    [/accounts?|registration|sign.?in|login|guest checkout/i, 'accounts'],
    [/checkout|check out|purchase|buy online/i, 'checkout'],
    [/payment|razorpay|stripe|paypal/i, 'payment'],
  ];
  for (const [pat, id] of priorityRules) {
    if (pat.test(quote) && rowIds.has(id)) return id;
  }
  for (const [key, [, pat]] of Object.entries(SPECS)) {
    if (pat.test(quote) && rowIds.has(key)) return key;
  }
  return '';
}

function recordEntry(kind: string, title: string, extra: Record<string, unknown> = {}): Entry {
  return {
    id: uid(),
    kind,
    title,
    state: 'Proposed',
    created: nowIso(),
    ...extra,
  } as Entry;
}

export interface PendingRevisionSettlement {
  preconditionSql: string;
  preconditionValues: Array<string | number>;
  statements: D1PreparedStatement[];
}

export async function buildPendingRevisionSettlement(
  db: D1Database,
  token: string,
  requirementId: string,
  revisionId: string,
  actorId: string | null,
  rationale: string,
  outcome: 'approved' | 'rejected',
  approvedText = ''
): Promise<PendingRevisionSettlement> {
  if (!revisionId) throw new HttpError(409, 'The pending requirement revision is unavailable.');
  const row = await db.prepare(
    `SELECT id, version, status, body FROM work_items WHERE id = ? AND project = ? AND kind = 'Requirement revision'`
  ).bind(revisionId, token).first<{ id: string; version: number; status: string; body: string }>();
  if (!row || !['submitted', 'under_review'].includes(row.status)) {
    throw new HttpError(409, 'This requirement revision is no longer pending review.');
  }
  const stamp = nowIso();
  const nextVer = Number(row.version) + 1;
  const body = safeJson(row.body, null) as Record<string, unknown> | null;
  if (!body || body.requirement !== requirementId) {
    throw new HttpError(409, 'This revision does not belong to the selected requirement.');
  }
  const proposed = typeof body.proposed === 'string' ? body.proposed.trim() : '';
  if (!proposed || (outcome === 'approved' && proposed !== approvedText.trim())) {
    throw new HttpError(409, 'The pending revision wording no longer matches the requirement.');
  }
  if (outcome === 'approved' && unresolvedPlaceholders(proposed).length > 0) {
    throw new HttpError(422, 'Replace unresolved placeholders before approving this revision.');
  }
  const updatedBody = {
    ...body,
    review_rationale: rationale,
    reviewed_by: actorId,
    reviewed_at: stamp,
  };
  const predicateSql = `SELECT 1 FROM work_items
    WHERE id=? AND project=? AND kind='Requirement revision' AND version=? AND status=?
      AND json_extract(body,'$.requirement')=? AND json_extract(body,'$.proposed')=?`;
  const predicateValues = [revisionId, token, Number(row.version), row.status, requirementId, body.proposed as string];
  return {
    preconditionSql: predicateSql,
    preconditionValues: predicateValues,
    statements: [
      db.prepare(
        `UPDATE work_items SET status=?, version=?, body=?, actor=?, at=?
         WHERE id=? AND project=? AND kind='Requirement revision' AND version=? AND status=?`
      ).bind(outcome, nextVer, JSON.stringify(updatedBody), actorId, stamp, revisionId, token, Number(row.version), row.status),
      db.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`)
        .bind(revisionId, nextVer, JSON.stringify(updatedBody), outcome, actorId, stamp),
    ],
  };
}

export async function prepareRequirementApproval(
  db: D1Database,
  token: string,
  row: Row,
  input: {
    answer: string;
    owner: string;
    origin: string;
    role: string;
    actorId: string | null;
    refinement?: string;
    rationale?: string;
  }
): Promise<PendingRevisionSettlement | undefined> {
  requireCap(input.role, 'requirement.approve');
  if (typeof input.answer !== 'string') throw new HttpError(422, 'Enter a valid requirement answer.');
  const clean = validateAnswer(row, input.answer);
  const pendingId = String(row.refinement_revision || '');
  if (input.refinement && input.refinement !== pendingId) {
    throw new HttpError(409, 'The pending requirement revision changed.');
  }
  let settlement: PendingRevisionSettlement | undefined;
  if (pendingId) {
    if (input.refinement !== pendingId) {
      throw new HttpError(409, 'Review the pending revision explicitly before approving.');
    }
    settlement = await buildPendingRevisionSettlement(
      db, token, row.id, pendingId, input.actorId,
      input.rationale || 'Requirement revision approved', 'approved', clean
    );
  }
  approveRow(row, clean, input.owner, input.origin, input.role);
  if (pendingId) {
    row.approved_revision = pendingId;
    delete row.refinement_revision;
  }
  return settlement;
}

export async function workCommand(
  db: D1Database,
  env: Env,
  token: string,
  action: string,
  body: { revision?: number; value?: string; key?: string; fields?: Record<string, string> },
  role: string,
  userId: string,
  actor: MutationActor
): Promise<Record<string, unknown>> {
  if (action === 'review') {
    requireCap(role, body.key ? 'register.review' : 'project.update');
  } else if (action !== 'requirement') {
    requireCap(role, 'project.update');
  }

  const item = await loadProject(db, token);
  if (typeof body.revision !== 'number' || body.revision < 1) {
    throw new HttpError(422, 'Revision must be a positive integer.');
  }
  if (item.revision !== body.revision) {
    throw new HttpError(409, 'Project changed. Reload to review the latest version.');
  }

  const value = typeof body.value === 'string' ? body.value : '';
  const key = typeof body.key === 'string' ? body.key : '';
  const f: Record<string, string> = { ...(body.fields ?? {}) };
  if (value.length > 64000) throw new HttpError(422, 'Value exceeds 64,000 characters.');
  if (key.length > 100) throw new HttpError(422, 'Key exceeds 100 characters.');
  if (Object.keys(f).length > 24) throw new HttpError(422, 'Too many fields.');

  const rows = item.rows as Row[];
  const records = (item.records ?? []) as Entry[];
  item.records = records;

  let label = '';
  let before = '';
  let after = value || JSON.stringify(f);
  let snapshot: [string, string] | undefined;

  switch (action) {
    case 'draft': {
      before = item.draft || '';
      item.draft = value;
      label = 'Saved manual brief';
      break;
    }

    case 'snapshot': {
      const snapLabel = value.trim().slice(0, 100) || 'Manual snapshot';
      snapshot = [snapLabel, JSON.stringify(item)];
      label = 'Saved snapshot';
      break;
    }

    case 'restore': {
      must(key && /^\d+$/.test(key), 'Select a snapshot.');
      const snapRow = await db.prepare(`SELECT body FROM snapshots WHERE project = ? AND id = ?`)
        .bind(token, Number(key))
        .first<{ body: string }>();
      if (!snapRow) throw new HttpError(404, 'Snapshot not found.');
      const saved = safeJson(snapRow.body, null) as Record<string, unknown> | null;
      must(saved && typeof saved === 'object', 'Select a snapshot.');
      const pending = await db.prepare(`SELECT id FROM work_items WHERE project=? AND kind='Requirement revision' AND status IN ('submitted','under_review') LIMIT 1`)
        .bind(token).first<{ id: string }>();
      if (pending) throw new HttpError(409, 'Resolve pending requirement revisions before restoring a snapshot.');
      if (Array.isArray(saved.rows)) {
        for (const row of saved.rows as Row[]) delete row.refinement_revision;
      }
      snapshot = ['Before restore', JSON.stringify(item)];
      for (const k of ['rows', 'records', 'draft', 'transcript'] as const) {
        if (k in saved) (item as any)[k] = saved[k];
      }
      const reset = restoredRows(item.rows as Row[], item.records as Entry[]);
      label = `Restored snapshot ${key}${reset ? ` (${reset} approval(s) require review)` : ''}`;
      break;
    }

    case 'interpret': {
      const text = value.trim();
      must(text.length > 0 && text.length <= 8000, 'Enter a client response of up to 8,000 characters.');
      const sourceRec = recordEntry('Client response', text);
      records.push(sourceRec);

      const newRefs: Ref[] = [];
      for (const ref of spans(text)) {
        ref.source = sourceRec.id;
        newRefs.push(ref);
        const target = matchTargetRow(ref.quote, rows);
        const targetRow = target ? rows.find((r) => r.id === target) : undefined;
        const previous = targetRow?.answer ?? '';
        records.push(
          recordEntry('Response', ref.quote, {
            related: target,
            evidence: ref.quote,
            reference: ref,
            previous,
          })
        );
      }

      const previousRefs: Ref[] = [
        ...spans(item.source || '').map((r) => ({ ...r, source: 'original' })),
        ...records
          .filter((rec) => rec.kind === 'Response' && rec.reference && rec.reference.source !== sourceRec.id)
          .map((rec) => rec.reference as Ref),
      ];
      const allConflicts = findConflicts([...previousRefs, ...newRefs], rows);
      const newQuoteSet = new Set(newRefs.map((r) => r.quote));
      for (const c of allConflicts) {
        if ((c.reference && newQuoteSet.has(c.reference.quote)) || (c.second && newQuoteSet.has(c.second.quote))) {
          records.push(c);
        }
      }
      label = 'Interpreted client response';
      break;
    }

    case 'split': {
      const row = lookup(rows, key);
      if (row.refinement_revision) throw new HttpError(409, 'Resolve the pending requirement revision before splitting it.');
      const idx = /^\d+$/.test(value) ? Number(value) : -1;
      must(Array.isArray(row.refs) && row.refs.length > 1 && idx >= 0 && idx < row.refs.length, 'Select one of the grouped references.');
      const [ref] = row.refs.splice(idx, 1);
      row.evidence = row.refs[0]?.quote ?? '';
      rows.push({
        ...row,
        id: uid(),
        title: `${row.title} · separate statement`,
        refs: [ref],
        evidence: ref.quote,
        lifecycle: 'Unreviewed',
        status: 'unclear',
        intent: intent(ref.quote),
        answer: '',
        owner: '',
        mergedInto: '',
      });
      label = `Separated evidence from ${row.title}`;
      break;
    }

    case 'requirement': {
      const row = lookup(rows, key);
      if (f.lifecycle === 'Confirmed') {
        requireCap(role, 'requirement.approve');
      } else {
        requireCap(role, 'requirement.edit');
      }
      const allowedFields = new Set(['lifecycle', 'owner', 'phase', 'question', 'answer', 'mergedInto', 'parent']);
      must(Object.keys(f).every((k) => allowedFields.has(k)), 'Unknown requirement field.');
      const targetPhase = f.phase ?? row.phase;
      const targetLifecycle = f.lifecycle ?? row.lifecycle;
      must(PHASES.includes(targetPhase) && STATES.includes(targetLifecycle), 'Choose a valid state and phase.');

      const pendingRevision = String(row.refinement_revision || '');
      if (pendingRevision) {
        const materialFields = ['answer', 'question', 'phase', 'parent', 'mergedInto', 'lifecycle'];
        const changesMaterialState = materialFields.some((field) => field in f && f[field] !== (row as any)[field]);
        if (f.lifecycle === 'Confirmed' || changesMaterialState) {
          throw new HttpError(409, 'Resolve the pending requirement revision before changing or approving it.');
        }
      }

      if (f.parent) {
        must(key !== 'accounts', 'The account decision must remain available to the assistant.');
        let cursor = f.parent;
        const seen = new Set<string>([key]);
        while (cursor) {
          must(!seen.has(cursor), 'This dependency would create a cycle.');
          seen.add(cursor);
          const anc = lookup(rows, cursor);
          cursor = anc.parent || '';
        }
      }

      if (f.mergedInto) {
        must(key !== 'accounts', 'Keep the account decision separate to preserve its dependencies.');
        const targetParent = lookup(rows, f.mergedInto);
        must(
          targetParent !== row &&
            !targetParent.mergedInto &&
            !rows.some((e) => e.mergedInto === key),
          'Select a separate group.'
        );
      }

      before = `${row.lifecycle} · ${row.answer || ''}`;
      if (f.lifecycle === 'Confirmed') {
        await prepareRequirementApproval(db, token, row, {
          answer: f.answer ?? row.answer,
          owner: f.owner ?? row.owner,
          origin: row.origin || 'Human approval',
          role,
          actorId: userId === 'local' ? null : userId,
        });
        if (row.refinement_revision) throw new HttpError(409, 'Resolve the pending requirement revision before approving it.');
        if (f.phase) row.phase = f.phase;
        if (f.question !== undefined) row.question = f.question;
        if (f.parent !== undefined) row.parent = f.parent;
        if (f.mergedInto !== undefined) row.mergedInto = f.mergedInto;
      } else {
        const materialChanged = ['answer', 'question', 'phase', 'parent', 'mergedInto'].some(
          (k) => k in f && f[k] !== (row as any)[k]
        );
        const wasConfirmed = row.lifecycle === 'Confirmed';
        for (const [fk, fv] of Object.entries(f)) {
          if (fk !== 'lifecycle' || !wasConfirmed || !materialChanged) {
            (row as any)[fk] = fv;
          }
        }
        if (wasConfirmed && materialChanged) {
          row.lifecycle = 'Unreviewed';
          row.decisionOrigin = 'Edited after approval';
          delete row.approved_revision;
        }
        syncRowStatus(row);
      }

      if ('parent' in f) {
        for (const r of rows) {
          const childrenCount = rows.filter((c) => c.parent === r.id).length;
          [r.severity, r.priorityReason] = assess(r, childrenCount);
        }
      }
      label = `Updated ${row.title}`;
      break;
    }

    case 'entry':
    case 'review': {
      let r: Entry;
      if (key) {
        r = lookup(records, key);
        must(r.kind !== 'Client response' && r.kind !== 'Scope change', 'Original responses and recorded changes are read-only.');
        if (r.kind === 'Response') {
          must(action === 'review', 'Review the original response without editing its wording.');
        }
      } else {
        const kind = f.kind ?? '';
        delete f.kind;
        must(WORK_KINDS.has(kind) && kind !== 'Response' && kind !== 'Conflict', 'Choose a valid register.');
        r = recordEntry(kind, value.trim(), { created: nowIso() });
        records.push(r);
      }

      must(
        Object.keys(f).every((k) => FIELD_NAMES.has(k)) &&
          Object.values(f).every((v) => typeof v === 'string' && v.length <= 8000),
        'Invalid register fields.'
      );

      if (f.related) lookup(rows, f.related);

      for (const dest of ['deliverable', 'parent'] as const) {
        if (f[dest]) {
          let node = lookup(records, f[dest]);
          must(node.kind === 'Deliverable', 'Choose a deliverable.');
          const seen = new Set<string>([r.id]);
          let cur: Entry | undefined = node;
          while (cur?.parent) {
            must(!seen.has(String(cur.parent)), 'A deliverable cannot contain itself.');
            seen.add(String(cur.parent));
            cur = lookup(records, String(cur.parent));
          }
        }
      }

      if (f.date) {
        must(/^\d{4}-\d{2}-\d{2}$/.test(f.date) && !Number.isNaN(Date.parse(f.date)), 'Use a valid calendar date in YYYY-MM-DD format.');
      }
      if (f.position) {
        must(/^\d+$/.test(f.position), 'Use a non-negative display order.');
      }
      if (f.access && (r.kind === 'Asset' || r.kind === 'Integration')) {
        const allowed = r.kind === 'Asset' ? ASSET_ACCESS : INTEGRATION_ACCESS;
        must(allowed.has(f.access), 'Choose a supported readiness status.');
      }
      if ('state' in f) {
        must(REVIEW_STATES.has(f.state), 'Choose a review state.');
        if (f.state === 'Confirmed') requireCap(role, 'register.review');
      }

      if (r.kind === 'Response' && f.state === 'Confirmed') {
        must(r.state === 'Proposed', 'Response already reviewed.');
        requireCap(role, 'requirement.approve');
        let targetRow = r.related ? rows.find((row) => row.id === r.related) : undefined;
        if (targetRow?.refinement_revision) {
          throw new HttpError(409, 'Resolve the pending revision before approving this stakeholder response.');
        }
        if (targetRow && (targetRow.answer || '') !== ((r.previous as string) || '')) {
          throw new HttpError(409, 'The decision changed after interpretation. Review this response again.');
        }
        if (!targetRow) {
          targetRow = {
            id: uid(),
            title: r.title.slice(0, 60),
            evidence: r.title,
            status: 'unclear',
            parent: '',
            question: 'Confirm this requirement.',
            choices: [],
            risk: '',
            answer: '',
            owner: '',
            refs: r.reference ? [r.reference] : [],
            category: 'Functional',
            lifecycle: 'Unreviewed',
            phase: 'Initial release',
            origin: 'Stakeholder response',
            intent: intent(r.title),
            severity: 'Medium',
            priorityReason: '',
          };
          rows.push(targetRow);
          r.related = targetRow.id;
        } else if (targetRow.answer && targetRow.answer !== r.title) {
          for (const rec of records) {
            if ((rec.kind === 'Deliverable' || rec.kind === 'Criterion') && rec.related === targetRow.id && rec.state === 'Confirmed') {
              rec.state = 'Proposed';
            }
          }
          records.push(recordEntry('Scope change', `${targetRow.title}: ${targetRow.answer} -> ${r.title}`, { related: targetRow.id }));
        }
        if (r.reference && !targetRow.refs.some((ref) => ref.quote === r.reference!.quote)) {
          targetRow.refs.push(r.reference);
        }
        targetRow.decisionOrigin = 'Stakeholder response';
        approveRow(targetRow, r.title, targetRow.owner || '', 'Stakeholder response', role);
        if (/quickly|modern|soon|\bfast\b|asap/i.test(r.title)) {
          records.push(recordEntry('Follow-up', `Clarify measurable target for: ${r.title}`, { related: targetRow.id }));
        }
      }

      if (r.kind === 'Conflict' && f.state === 'Confirmed') {
        const res = (f.resolution ?? (r.resolution as string) ?? '').trim();
        must(res.length > 0, 'Record the agreed resolution.');
      }
      if (f.evidence) {
        must((item.source || '').includes(f.evidence), 'Evidence must be an exact quotation.');
      }

      before = `${r.title} · ${r.state}`;
      if (action === 'entry') {
        must(value.trim().length > 0, 'Enter a description.');
        r.title = value.trim().slice(0, 2000);
      }
      if (r.kind === 'Response' && 'related' in f && f.related !== r.related) {
        must(r.state === 'Proposed' && !('state' in f), 'Rematch before approving.');
        r.previous = f.related ? lookup(rows, f.related).answer : '';
      }
      Object.assign(r, f, { updated: nowIso() });
      label = `${r.kind} · ${r.title.slice(0, 80)}`;
      break;
    }

    case 'remove': {
      const r = lookup(records, key);
      must(
        (r.kind === 'Deliverable' || r.kind === 'Criterion') &&
          !records.some((other) => other.parent === key || other.deliverable === key),
        'Remove linked items first.'
      );
      before = r.title;
      item.records = records.filter((other) => other.id !== key);
      label = `Removed ${r.kind}`;
      break;
    }

    case 'breakdown':
    case 'criteria': {
      const row = lookup(rows, key);
      must(
        row.lifecycle === 'Confirmed' && !['Future phase', 'Deferred'].includes(row.phase) && row.intent !== 'Excluded',
        'Approve a current-release requirement first.'
      );
      if (action === 'criteria') {
        let names = /cart|basket/i.test(row.answer || '')
          ? [
              'Verify items can be added, updated, and removed in the cart.',
              'Verify the cart subtotal and item count reflect the current selection.',
            ]
          : [
              `Demonstrate the agreed behaviour: ${row.answer}`,
              `Have the reviewer verify the outcome against “${row.answer}”.`,
            ];
        if (item.use_groq && env.GROQ_API_KEY) {
          try {
            const data = await groqComplete(
              'Generate 2 to 6 concise, testable acceptance criteria for this confirmed requirement. Return JSON {"components":["..."]}.',
              { title: row.title, answer: row.answer },
              650,
              { type: 'object', properties: { components: { type: 'array', items: { type: 'string' } } }, required: ['components'] },
              env
            );
            if (Array.isArray(data?.components) && data.components.length >= 1 && data.components.length <= 8) {
              names = data.components.map((c: unknown) => String(c).trim()).filter(Boolean).slice(0, 8);
            }
          } catch {
            // Silent local fallback for criteria
          }
        }
        names.forEach((name, i) => {
          records.push(recordEntry('Criterion', name, { related: key, parent: '', position: String(i + 1) }));
        });
        label = `Generated criteria for ${row.title}`;
      } else {
        let names: string[];
        if (item.use_groq && env.GROQ_API_KEY) {
          try {
            const data = await groqComplete(
              'Break this confirmed requirement into 2 to 8 concrete deliverables. Return JSON {"components":["..."]}.',
              { title: row.title, answer: row.answer },
              650,
              { type: 'object', properties: { components: { type: 'array', items: { type: 'string' } } }, required: ['components'] },
              env
            );
            if (!Array.isArray(data?.components) || data.components.length === 0) {
              throw new Error('Invalid breakdown');
            }
            names = data.components.map((c: unknown) => String(c).trim()).filter(Boolean).slice(0, 8);
          } catch (exc) {
            if (exc instanceof GroqProviderError || exc instanceof Error) {
              throw new HttpError(503, 'Groq could not generate a breakdown. Add components manually or retry.');
            }
            throw exc;
          }
        } else {
          names = (row.answer || '')
            .split(/\band\b|[,;]/i)
            .map((s) => s.replace(/^[.\s]+|[.\s]+$/g, ''))
            .filter(Boolean);
        }
        const top = recordEntry('Deliverable', row.title, { related: key });
        records.push(top);
        names.forEach((name, i) => {
          records.push(recordEntry('Deliverable', name, { related: key, parent: top.id, position: String(i + 1) }));
        });
        label = `Broke down ${row.title}`;
      }
      break;
    }

    default:
      throw new HttpError(404, 'Unknown project action.');
  }

  const reviewTarget = action === 'review' && key ? records.find((record) => record.id === key) : undefined;
  const capability = action === 'requirement'
    ? (f.lifecycle === 'Confirmed' ? 'requirement.approve' : 'requirement.edit')
    : action === 'review' && f.state === 'Confirmed'
      ? reviewTarget?.kind === 'Response' ? 'requirement.approve' : 'register.review'
      : 'project.update';
  await saveProject(db, item, label, before, after, snapshot, {
    actor: actor.userId,
    preconditions: [authorizationGuard(token, actor, capability)],
  });
  const updated = await loadProject(db, token);
  return workspaceProjection(updated);
}
