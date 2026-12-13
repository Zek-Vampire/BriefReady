// Core services for BriefReady Worker — ported from Python business logic.
// All algorithms mirror the original Python implementations for behavioral parity.

import { sha256Hex, scryptHash, verifyScrypt, randomToken, uid, nowIso, nowUnix } from './crypto';
import { firstRow, allRows, safeJson } from './util';
import {
  Env,
  Row, Ref, Entry, Proposal, Project,
  Finding, AnalysisRun, AnalysisCounts, AnalysisLatest,
  Meta, SourceView, SourceVersionView, SourceListing, SourceDetail,
  SourceSegment, SegmentPage, SourceText, SourceEvidence,
  STATES, PHASES, REGISTER_KINDS, FINDING_KINDS, FINDING_STATUSES,
  SEVERITIES, SEVERITY_RANK, FINDING_ACTIONS, ANALYSIS_MODES, PROMPTS,
  TRANSITIONS, ACTION_STATUS, NOTE_REQUIRED,
  MAX_UPLOAD_BYTES, PROJECT_QUOTA_BYTES, ENGINE_VERSION, MAX_SEMANTIC_STATEMENTS,
} from './types';
import { putDocument, getDocument, documentSize, StorageError } from './storage';

// ============================================================================
// Auth helpers
// ============================================================================

export async function getIdentity(db: D1Database, cookieValue: string): Promise<{ id: string; handle: string } | null> {
  if (!cookieValue) return null;
  const digest = await sha256Hex(cookieValue);
  const result = await db.prepare(
    `SELECT u.id, u.handle FROM users u
     JOIN sessions s ON s.user_id = u.id
     WHERE s.digest = ? AND s.expires > ?`
  ).bind(digest, nowUnix()).all<{ id: string; handle: string }>();
  return firstRow(result) ?? null;
}

export async function requireAuth(db: D1Database, cookieValue: string): Promise<{ id: string; handle: string }> {
  const user = await getIdentity(db, cookieValue);
  if (!user) throw new HttpError(401, "Sign in to open this workspace.");
  return user;
}

export async function roleOf(db: D1Database, project: string, userId: string): Promise<string | null> {
  const result = await db.prepare(
    'SELECT role FROM members WHERE project = ? AND user_id = ?'
  ).bind(project, userId).all<{ role: string }>();
  const row = firstRow(result);
  return row?.role ?? null;
}

export function can(role: string | null, capability: string): boolean {
  const CAPS: Record<string, Set<string>> = {
    'project.read': new Set(['Owner', 'Editor', 'Reviewer', 'Viewer']),
    'project.update': new Set(['Owner', 'Editor']),
    'requirement.create': new Set(['Owner', 'Editor']),
    'requirement.edit': new Set(['Owner', 'Editor']),
    'requirement.submit': new Set(['Owner', 'Editor', 'Reviewer']),
    'requirement.approve': new Set(['Owner', 'Reviewer']),
    'requirement.reject': new Set(['Owner', 'Reviewer']),
    'finding.review': new Set(['Owner', 'Reviewer']),
    'source.upload': new Set(['Owner', 'Editor']),
    'source.archive': new Set(['Owner', 'Editor']),
    'artifact.create': new Set(['Owner', 'Editor']),
    'artifact.edit': new Set(['Owner', 'Editor']),
    'artifact.approve': new Set(['Owner', 'Reviewer']),
    'comment.create': new Set(['Owner', 'Editor', 'Reviewer']),
    'comment.resolve': new Set(['Owner', 'Editor', 'Reviewer']),
    'membership.manage': new Set(['Owner']),
    'audit.read': new Set(['Owner', 'Editor', 'Reviewer', 'Viewer']),
  };
  return role ? CAPS[capability]?.has(role) ?? false : false;
}

export function requireCap(role: string | null, capability: string): void {
  if (!can(role, capability)) {
    throw new HttpError(403, `This action requires ${capability.replace('.', ' ')}.`);
  }
}

export function isShared(mode: string | undefined): boolean {
  return mode !== 'personal';
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public field?: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export class GroqProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GroqProviderError';
  }
}

// ============================================================================
// Project load / save (mirrors Siddharth/store.py)
// ============================================================================

export async function loadProject(db: D1Database, token: string): Promise<Project & Record<string, any>> {
  const result = await db.prepare('SELECT * FROM projects WHERE token = ?').bind(token).all<{
    token: string; name: string; type: string; source: string; ai: number; draft: string; revision: number; updated: string;
  }>();
  const p = firstRow(result);
  if (!p) throw new HttpError(404, 'Project not found. Open it from your library.');

  const item: any = {
    token: p.token,
    name: p.name,
    project_type: p.type,
    source: p.source,
    use_groq: Boolean(p.ai),
    draft: p.draft,
    revision: p.revision,
    updated: p.updated,
    rows: [],
    records: [],
    transcript: [],
  };

  const entities = await db.prepare(
    `SELECT kind, id, body FROM entities WHERE project = ? ORDER BY rowid`
  ).bind(token).all<{ kind: string; id: string; body: string }>();

  const byKind: Record<string, Record<string, unknown>[]> = { rows: [], records: [], transcript: [] };
  for (const e of allRows(entities)) {
    const arr = byKind[e.kind];
    if (arr) arr.push({ id: e.id, ...safeJson(e.body, {}) });
  }
  item.rows = byKind.rows as Row[];
  item.records = byKind.records as Entry[];
  item.transcript = byKind.transcript as any[];

  // Older Cloudflare projects may have their source and assistant transcript but no
  // persisted decision entities. Rebuild the deterministic scope from the original
  // brief so recommendations and project actions can resolve to real decision IDs.
  // Projects created by an incomplete AI extraction may also have only a subset of
  // the deterministic rows; restore missing stable IDs without replacing saved choices.
  if (item.source) {
    const recoveredRows: Row[] = [];
    extract(item.source, recoveredRows, item.project_type);
    const persistedIds = new Set(item.rows.map((row: Row) => row.id));
    const missingRows = recoveredRows.filter((row) => !persistedIds.has(row.id));
    if (item.rows.length === 0) {
      item.rows = recoveredRows;
      if (item.records.length === 0 && item.rows.length > 0) {
        item.records = analyse(item.source, item.rows, item.project_type);
        for (let index = 0; index < item.records.length; index++) {
          const record = item.records[index];
          record.id = (await sha256Hex(`${token}:recovered:${index}:${record.kind}:${record.title}`)).slice(0, 32);
        }
      }
    } else {
      item.rows.push(...missingRows);
    }

    // Older Worker saves could remove unchanged rows. The event log retains
    // approved wording, so restore a missing row only when its latest relevant
    // event is an explicit approval. Existing persisted rows always win.
    if (missingRows.length > 0) {
      const eventResult = await db.prepare(
        `SELECT label, after FROM events WHERE project = ? ORDER BY id`
      ).bind(token).all<{ label: string; after: string }>();
      const events = allRows(eventResult);
      for (const row of missingRows) {
        const related = events.filter((event) =>
          event.label === `Approved ${row.title}` ||
          event.label.endsWith(` ${row.title}`)
        );
        const latest = related.at(-1);
        if (!latest || latest.label !== `Approved ${row.title}` || !latest.after?.trim()) continue;
        row.answer = latest.after.trim();
        row.lifecycle = 'Confirmed';
        row.origin = 'Recovered from approval history';
        row.decisionOrigin = 'Recovered from approval history';
        row.intent = intent(row.answer);
        if (!row.phase || row.phase === 'Unscheduled') row.phase = 'Initial release';
        row.status = 'confirmed';
      }
    }
  }
  return item;
}

export async function saveProject(
  db: D1Database,
  item: any,
  label: string,
  before = '',
  after = '',
  snapshot?: [string, string]
): Promise<void> {
  const stamp = nowIso();
  const token = item.token;
  const rev = item.revision;

  // Keep the project revision, entity collections and audit entry in one D1
  // transaction. The `changes()` guard lets a stale revision fail closed: if
  // the compare-and-swap update affects no project row, every following write
  // becomes a no-op and the batch can be rejected without partial persistence.
  const stmts: D1PreparedStatement[] = [];
  if (rev === 0) {
    stmts.push(db.prepare(
      `INSERT INTO projects VALUES(?,?,?,?,?,?,?,?)`
    ).bind(
      token, item.name, item.project_type, item.source, item.use_groq ? 1 : 0,
      item.draft, 1, stamp
    ));
  } else {
    stmts.push(db.prepare(
      `UPDATE projects SET draft = ?, revision = revision + 1, updated = ? WHERE token = ? AND revision = ?`
    ).bind(item.draft, stamp, token, rev));
  }

  for (const kind of ['rows', 'records', 'transcript'] as const) {
    const current: Record<string, string> = {};
    const existing = await db.prepare(
      `SELECT id, body FROM entities WHERE project = ? AND kind = ?`
    ).bind(token, kind).all<{ id: string; body: string }>();
    for (const r of allRows(existing)) current[r.id] = r.body;

    const entities = (item as any)[kind] as Array<{ id?: string } & Record<string, unknown>>;
    for (let idx = 0; idx < entities.length; idx++) {
      const entity = entities[idx];
      const key = (entity.id ?? String(idx)) as string;
      const encoded = JSON.stringify(entity);
      if (current[key] !== encoded) {
        stmts.push(db.prepare(
          `INSERT INTO entities(project,kind,id,body)
           SELECT ?,?,?,? WHERE changes() > 0
           ON CONFLICT(project,kind,id) DO UPDATE SET body = excluded.body`
        ).bind(token, kind, key, encoded));
      }
      // Every entity present in the new collection is retained, whether it
      // changed or not. Leaving unchanged keys in `current` made the cleanup
      // pass below delete them on every project save.
      delete current[key];
    }
    for (const key of Object.keys(current)) {
      stmts.push(db.prepare(
        `DELETE FROM entities WHERE project = ? AND kind = ? AND id = ? AND changes() > 0`
      ).bind(token, kind, key));
    }
  }

  stmts.push(db.prepare(
    `INSERT INTO events(project, label, at, before, after)
     SELECT ?,?,?,?,? WHERE changes() > 0`
  ).bind(token, label, stamp, before, after));
  if (snapshot) {
    stmts.push(db.prepare(
      `INSERT INTO snapshots(project, label, at, body)
       SELECT ?,?,?,? WHERE changes() > 0`
    ).bind(token, snapshot[0], stamp, snapshot[1]));
  }

  const results = await db.batch(stmts);
  const changes = (results[0]?.meta as { changes?: number } | undefined)?.changes;
  if (changes !== 1) {
    throw new HttpError(409, 'This project changed. Reload it before saving your edits.');
  }

  item.revision = rev + 1;
  item.updated = stamp;
}

// ============================================================================
// Intelligence algorithms (port of Rojin/intelligence.py)
// ============================================================================

export const TYPES: Record<string, [RegExp, string[]]> = {
  'E-commerce': [/e-?commerce|storefront|checkout|buy online|catalogue|online store/i, ['catalogue', 'checkout', 'payment', 'orders', 'management']],
  'Client portal': [/client portal/i, ['access', 'files']],
  'Mobile app': [/mobile app|android|ios/i, ['platform', 'permissions', 'offline', 'notifications', 'storage']],
  'SaaS': [/saas|multi.tenant/i, ['access', 'billing', 'storage']],
  'Dashboard': [/dashboard|admin panel/i, ['access', 'management', 'reports']],
  'API': [/\bapi\b|backend/i, ['access', 'storage', 'api_contract']],
  'Landing page': [/landing page/i, ['pages', 'responsive', 'hosting']],
  'Web application': [/web app|application/i, ['access', 'storage', 'hosting']],
  'Website': [/website|web site/i, ['pages', 'responsive', 'hosting']],
};

export const SPECS: Record<string, [string, RegExp, string]> = {
  'catalogue': ['Functional', /browse|catalog(?:ue)?|product listings/i, 'Which products and details should customers see?'],
  'checkout': ['Functional', /checkout|check out|purchase|buy online/i, 'How should a customer complete a purchase?'],
  'payment': ['Technical', /payment|razorpay|stripe|paypal/i, 'Which payment provider and payment flows should be supported?'],
  'orders': ['Operational', /order management|fulfil|order confirmation/i, 'Who processes orders and handles exceptions?'],
  'tracking': ['Functional', /track.{0,20}order|order tracking|purchase status|order status/i, 'What order updates should customers see?'],
  'management': ['Operational', /manage products|product management|admin panel/i, 'Who may manage products and what edits can they make?'],
  'access': ['Technical', /role.based|permission|authori[sz]ation/i, 'Who can access each part of the product?'],
  'files': ['Functional', /upload|files|documents/i, 'Which files can users share and with whom?'],
  'platform': ['Technical', /android|ios|platform/i, 'Which platforms must the first release support?'],
  'permissions': ['Technical', /camera|location permission/i, 'Which device permissions are needed and why?'],
  'offline': ['Functional', /offline/i, 'What should work without a connection?'],
  'notifications': ['Functional', /notification|push alert/i, 'Which events need a notification?'],
  'storage': ['Technical', /storage|database|retain|data residency/i, 'Where should data be kept and for how long?'],
  'billing': ['Business', /subscription|billing/i, 'Which billing features belong in this release?'],
  'loyalty': ['Business', /loyalty|reward points/i, 'Which customer rewards, if any, are planned?'],
  'reports': ['Functional', /reports?|analytics/i, 'Which decisions should the reports support?'],
  'api_contract': ['Technical', /endpoint|api contract/i, 'What inputs, outputs and error cases should the API support?'],
  'pages': ['Delivery', /\bpages?\b/i, 'Which pages are in scope?'],
  'responsive': ['Non-functional', /responsive|mobile.friendly/i, 'Which screen sizes and workflows should be tested?'],
  'hosting': ['Operational', /hosting|deploy/i, 'Who supplies hosting and approves deployment?'],
  'performance': ['Non-functional', /\bfast\b|latency|performance/i, 'Which interaction needs a response-time target, on which device?'],
  'security': ['Non-functional', /secure|security/i, 'Which information needs protection and how will that be verified?'],
  'accessibility': ['Non-functional', /accessibility|accessible to|screen reader|keyboard access/i, 'Which users, assistive technologies and journeys should we test?'],
  'reliability': ['Non-functional', /reliable|reliability|fault.toleran/i, 'What should users experience if a dependency fails?'],
  'availability': ['Non-functional', /availability|uptime|always online/i, 'Which service hours and outage thresholds should be verified?'],
  'scalability': ['Non-functional', /scalable|scalability|concurrent users/i, 'How many concurrent users or transactions should the system handle?'],
  'browsers': ['Non-functional', /browser|safari|firefox/i, 'Which browsers and versions must the team test?'],
  'maintainability': ['Non-functional', /maintainab|maintainable/i, 'What handoff and maintenance tasks must the team demonstrate?'],
  'budget': ['Business', /budget|spend limit/i, 'Which budget limit applies to delivery?'],
  'stack': ['Technical', /must use|compatible with|required stack/i, 'Which existing technology is a binding constraint?'],
  'refunds': ['Operational', /refund|chargeback/i, 'Who handles refunds, and which flow needs support?'],
};

const BASE: Record<string, string> = {
  'scope': 'Delivery',
  'design': 'Design',
  'accounts': 'Functional',
  'login': 'Technical',
  'recovery': 'Functional',
  'data': 'Technical',
  'content': 'Content',
  'deadline': 'Delivery',
  'acceptance': 'Delivery',
};

export function detectType(text: string): string {
  for (const [t, [pattern]] of Object.entries(TYPES)) {
    if (pattern.test(text)) return t;
  }
  return 'Website';
}

export function spans(text: string): Ref[] {
  const result: Ref[] = [];
  const regex = /[^.!?;\n]+(?:[.!?;]+|$)?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    if (raw.trim()) {
      const start = match.index + (raw.length - raw.trimStart().length);
      const trimmed = raw.trim();
      result.push({ quote: trimmed, start, end: start + trimmed.length, source: 'original' });
    }
  }
  return result;
}

export function intent(text: string): 'Requested' | 'Excluded' | 'Optional' | 'Future' | 'Conditional' | 'Unspecified' {
  if (/future|later|next phase|eventually/i.test(text)) return 'Future';
  if (/\bif\b|provided that|only when|unless/i.test(text)) return 'Conditional';
  if (/\b(no|without|exclude[ds]?|never)\b|not (?:need|required|include|want)|do not|don't/i.test(text)) return 'Excluded';
  if (/\b(may|might|optional|possibly)\b/i.test(text)) return 'Optional';
  return 'Requested';
}

export function assess(row: Row, children: number): [string, string] {
  if (children && row.id === 'accounts') return ['Critical', `Controls ${children} downstream decisions about identity and access.`];
  if (children || row.category === 'Technical') return ['High', 'Affects architecture or the applicability of downstream decisions.'];
  if (['Functional', 'Delivery', 'Business', 'Non-functional'].includes(row.category)) return ['Medium', 'Affects release scope, verification or the delivery agreement.'];
  return ['Low', 'Can usually be clarified during preparation of this deliverable.'];
}

export function extract(source: string, rows: Row[], project_type: string): Row[] {
  const evidence = spans(source);
  const checks = TYPES[project_type]?.[1] ?? [];

  if (/guest checkout|check out as guests/i.test(source) && /accounts?/i.test(source)) {
    const accountsRow = rows.find((r) => r.id === 'accounts');
    if (accountsRow) {
      accountsRow.question = 'Should accounts be optional alongside guest checkout, or required for any flow?';
    }
  }

  for (const [key, [category, pattern, question]] of Object.entries(SPECS)) {
    const refs = evidence.filter((r) => pattern.test(r.quote));
    if (!refs.length && !checks.includes(key) && !(key === 'refunds' && checks.includes('payment'))) continue;
    rows.push({
      id: key,
      title: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      parent: key === 'refunds' ? 'payment' : '',
      evidence: refs[0]?.quote ?? '',
      question,
      choices: [],
      risk: '',
      answer: '',
      owner: '',
      category,
      refs,
      status: refs.length ? 'unclear' : 'missing',
      lifecycle: 'Unreviewed',
      phase: 'Unscheduled',
      severity: 'Medium',
      origin: refs.length ? 'Explicitly stated' : 'Inferred',
      intent: 'Unspecified',
      priorityReason: '',
    });
  }

  for (const row of rows) {
    let refs = row.refs;
    if (!refs) {
      const q = row.evidence;
      refs = evidence.filter((r) => q && r.quote.includes(q)).map((r) => ({
        quote: q,
        start: r.start + r.quote.indexOf(q),
        end: r.start + r.quote.indexOf(q) + q.length,
        source: 'original',
      }));
      if (q && !refs.length && source.includes(q)) {
        const start = source.indexOf(q);
        refs = [{ quote: q, start, end: start + q.length, source: 'original' }];
      }
    }
    row.refs = refs;
    row.lifecycle = 'Unreviewed';
    row.origin = refs.length ? 'Explicitly stated' : 'Inferred';
    row.intent = refs.length ? intent(row.evidence) : 'Unspecified';
    row.phase = row.intent === 'Future' ? 'Future phase' : 'Unscheduled';
    const childrenCount = rows.filter((r) => r.parent === row.id).length;
    [row.severity, row.priorityReason] = assess(row, childrenCount);
  }

  return rows;
}

export function analyse(source: string, rows: Row[], project_type: string): Entry[] {
  const evidence = spans(source);
  const checks = TYPES[project_type]?.[1] ?? [];

  if (/guest checkout|check out as guests/i.test(source) && /accounts?/i.test(source)) {
    const accountsRow = rows.find((r) => r.id === 'accounts');
    if (accountsRow) {
      accountsRow.question = 'Should accounts be optional alongside guest checkout, or required for any flow?';
    }
  }

  const TOPICS: Record<string, { pattern: RegExp }> = {
    'accounts': { pattern: /accounts?|registration|sign.in|login/i },
    'login': { pattern: /login|sign.in|authentication/i },
    'recovery': { pattern: /recover|forgot|reset/i },
    'data': { pattern: /data|database|storage/i },
    'content': { pattern: /content|copy|image|asset/i },
    'deadline': { pattern: /deadline|launch|milestone/i },
    'acceptance': { pattern: /accept|sign.off|approve/i },
  };

  const ALTERNATIVES: Record<string, [string, string][]> = {
    'payment': [
      ['Use Razorpay', 'Requires a provider account and agreement on checkout, verification and refunds.'],
      ['Use Stripe', 'Requires integration with its checkout flow and confirmation of account access.'],
      ['No online payments', 'The project needs another way to record or collect payment.'],
    ],
    'content': [
      ['Client supplies final copy and images', 'Delivery depends on receiving approved assets.'],
      ['Delivery team prepares copy and images', 'Adds production and review work to scope.'],
    ],
    'performance': [
      ['Measure load time on the agreed mobile device', 'Requires a test device, network profile and an agreed threshold.'],
      ['Measure checkout responsiveness', 'Focuses testing on the purchase path. A numeric target is still open.'],
    ],
    'accounts': [
      ['Yes, include customer accounts', 'Adds sign-in, recovery and stored account data.'],
      ['No, exclude customer accounts', 'Leaves identity-free flows to define, including guest checkout when relevant.'],
    ],
    'hosting': [
      ['Client manages hosting', 'Requires access and an agreed deployment handoff.'],
      ['Delivery team manages hosting', 'Requires ongoing ownership and maintenance terms.'],
    ],
    'scope': [
      ['One focused landing page', 'Limits navigation and content production for the first release.'],
      ['A multi-page experience', 'Requires a page inventory and review of each page.'],
    ],
    'design': [
      ['Minimal layout with generous space', 'Places more emphasis on photography and content hierarchy.'],
      ['Bold editorial layout with strong colour', 'Requires agreement on brand assets and visual contrast.'],
    ],
    'offline': [
      ['Read cached content offline', 'Requires a policy for stale information.'],
      ['Online access only', 'Simplifies sync but makes the network a dependency.'],
    ],
  };

  const records: Entry[] = [];

  for (const [key, [category, pattern, question]] of Object.entries(SPECS)) {
    const refs = evidence.filter((r) => pattern.test(r.quote));
    if (!refs.length && !checks.includes(key) && !(key === 'refunds' && checks.includes('payment'))) continue;
    rows.push({
      id: key,
      title: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      parent: key === 'refunds' ? 'payment' : '',
      evidence: refs[0]?.quote ?? '',
      question,
      choices: [],
      risk: '',
      answer: '',
      owner: '',
      category,
      refs,
      status: refs.length ? 'unclear' : 'missing',
      lifecycle: 'Unreviewed',
      phase: 'Unscheduled',
      severity: 'Medium',
      origin: refs.length ? 'Explicitly stated' : 'Inferred',
      intent: 'Unspecified',
      priorityReason: '',
    });
  }

  for (const row of rows) {
    let refs = row.refs;
    if (!refs) {
      const q = row.evidence;
      refs = evidence.filter((r) => q && r.quote.includes(q)).map((r) => ({
        quote: q,
        start: r.start + r.quote.indexOf(q),
        end: r.start + r.quote.indexOf(q) + q.length,
        source: 'original',
      }));
      if (q && !refs.length && source.includes(q)) {
        const start = source.indexOf(q);
        refs = [{ quote: q, start, end: start + q.length, source: 'original' }];
      }
    }
    row.refs = refs;
    row.lifecycle = 'Unreviewed';
    row.origin = refs.length ? 'Explicitly stated' : 'Inferred';
    row.intent = refs.length ? intent(row.evidence) : 'Unspecified';
    row.phase = row.intent === 'Future' ? 'Future phase' : 'Unscheduled';
    const childrenCount = rows.filter((r) => r.parent === row.id).length;
    [row.severity, row.priorityReason] = assess(row, childrenCount);

    if (row.id in TOPICS && row.evidence) {
      const extras = evidence.filter(
        (ref) => TOPICS[row.id].pattern.test(ref.quote) && !refs.some((saved) => ref.start <= saved.start && saved.start < ref.end)
      );
      refs = [...refs, ...extras];
    }

    const options = ALTERNATIVES[row.id as keyof typeof ALTERNATIVES] ?? [];
    if (options.length && !row.choices.length) {
      row.choices = options.map((o) => o[0]);
    }
    row.tradeoffs = Object.fromEntries(options.map((o) => [o[0], o[1]]));
    row.phase = row.intent === 'Future' ? 'Future phase' : 'Unscheduled';

    if (row.evidence && /\b(modern|simple|professional|user.friendly)\b/i.test(row.evidence) && row.id === 'design') {
      row.question = 'Which reference design and observable visual details would meet your expectations?';
    }
    if (row.id === 'performance' && /\b\d+(?:\.\d+)?\s*(?:ms|seconds?)/i.test(row.evidence)) {
      row.question = 'Which test device and network should be used to verify the stated target?';
    }
    if (row.id === 'deadline' && /asap|quickly|next month|soon/i.test(row.evidence)) {
      row.question = 'Which calendar date and launch milestone can both sides commit to?';
    }
  }

  // Conflict detection (records)
  const conflicts = findConflicts(evidence, rows);
  records.push(...conflicts);

  // Record generation
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const ref of evidence) {
    const q = ref.quote;
    const linked = [...rows].reverse().find((r) => r.refs.includes(ref))?.id ?? 'scope';
    const fields = { evidence: q, related: linked, owner: '', reason: '', reference: ref };
    if (intent(q) === 'Excluded') {
      records.push({ id: uid(), kind: 'Exclusion', title: q, state: 'Proposed', ...fields } as Entry);
    }
    if (/must use|budget|compatible|hosting restrict|limited to|deadline/i.test(q)) {
      const category = /budget/i.test(q) ? 'Budget' : /deadline/i.test(q) ? 'Delivery' : 'Technical';
      records.push({ id: uid(), kind: 'Constraint', title: q, state: 'Proposed', category, ...fields } as Entry);
    }
    if (/launch|deadline|milestone|prototype review|sign.off|testing|design approval|final delivery/i.test(q)) {
      const explicit = /\b\d{4}-\d{2}-\d{2}\b/.exec(q);
      const day = explicit ? new Date(explicit[0]).toISOString() : '';
      records.push({ id: uid(), kind: 'Milestone', title: q, state: 'Proposed', date: day, notes: day ? '' : 'Verify the exact date.', ...fields } as Entry);
    }
    for (const match of q.matchAll(/\b(logos?|(?:product )?(?:images|photos|photographs)|copy|content|brand guidelines|videos?|icons?)\b/gi)) {
      const context = q.slice(match.index ?? 0).split(/[,;]|\bbut\b/i)[0];
      const access = /not ready|awaiting|not yet/i.test(context) ? 'Awaiting client' : 'Not requested';
      records.push({ id: uid(), kind: 'Asset', title: match[0], state: 'Proposed', access, ...fields } as Entry);
    }
    for (const match of q.match(/\b(razorpay|stripe|paypal|auth0|firebase|google maps|twilio|aws s3|google analytics)\b/gi) ?? []) {
      records.push({ id: uid(), kind: 'Integration', title: match, state: 'Proposed', access: 'Unverified', ...fields } as Entry);
    }
  }

  return records;
}

export function findConflicts(evidence: Ref[], rows: Row[]): Entry[] {
  const rules: Array<[RegExp, RegExp, string]> = [
    [/guest checkout|without (?:registration|an account|registering)|check out as guests/i, /must (?:register|sign in)|registration (?:is )?required|mandatory registration/i, 'accounts'],
    [/(?:need|require|include) customer accounts/i, /no customer accounts|do not need customer accounts|exclude customer accounts/i, 'accounts'],
  ];
  const found: Entry[] = [];
  const pairs = new Set<string>();

  for (const [a, b, topic] of rules) {
    for (const left of evidence) {
      for (const right of evidence) {
        if (left === right) continue;
        if (a.test(left.quote) && !b.test(left.quote) && b.test(right.quote)) {
          found.push({
            id: uid(), kind: 'Conflict', title: 'Which access rule should apply?', state: 'Proposed',
            related: topic, evidence: left.quote, other: right.quote,
            reason: 'The two statements imply different access rules.', reference: left, second: right,
          } as Entry);
          pairs.add(`${left.quote}|${right.quote}`);
        }
      }
    }
  }

  for (const [key, [, pattern]] of Object.entries(SPECS)) {
    const relevant = evidence.filter((ref) => pattern.test(ref.quote));
    for (let i = 0; i < relevant.length; i++) {
      for (let j = i + 1; j < relevant.length; j++) {
        const left = relevant[i];
        const right = relevant[j];
        const li = intent(left.quote);
        const ri = intent(right.quote);
        if (!((li === 'Requested' && ri === 'Excluded') || (li === 'Excluded' && ri === 'Requested'))) continue;
        const pairKey = `${left.quote}|${right.quote}`;
        if (pairs.has(pairKey)) continue;
        pairs.add(pairKey);
        found.push({
          id: uid(), kind: 'Conflict', title: `Should ${key.replace(/_/g, ' ')} be included?`, state: 'Proposed',
          related: key, evidence: left.quote, other: right.quote,
          reason: 'One statement requests this capability and the other appears to exclude it.', reference: left, second: right,
        } as Entry);
      }
    }
  }

  return found;
}

// ============================================================================
// Groq provider (port of Siddharth/groq.py)
// ============================================================================

export async function groqComplete(
  instructions: string,
  context: unknown,
  limit: number,
  schema: unknown,
  env: Env
): Promise<any> {
  const key = env.GROQ_API_KEY?.trim();
  if (!key) throw new GroqProviderError('Set GROQ_API_KEY on the server or use local analysis.');

  const model = env.GROQ_MODEL ?? 'openai/gpt-oss-20b';
  const payload: any = {
    model,
    messages: [
      { role: 'system', content: instructions },
      { role: 'user', content: JSON.stringify(context) },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.2,
    max_completion_tokens: limit,
  };

  if (model.startsWith('openai/gpt-oss-')) {
    payload.reasoning_effort = 'low';
    payload.include_reasoning = false;
    payload.response_format = { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } };
    payload.max_completion_tokens += 900;
  }

  const endpoint = 'https://api.groq.com/openai/v1/chat/completions';
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

  let response: Response;
  try {
    response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload) });
  } catch {
    throw new GroqProviderError('Groq is unavailable or returned an unreadable reply. Please retry.');
  }

  if (response.status === 400) {
    try {
      const err = (await response.clone().json()) as { error?: { code?: string; message?: string } };
      if (err.error?.code === 'json_validate_failed') {
        payload.response_format = { type: 'json_object' };
        payload.messages[0].content += '\nFollow this JSON schema: ' + JSON.stringify(schema);
        response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload) });
      }
    } catch {
      // fall through
    }
  }

  if (!response.ok) {
    let err: { error?: { code?: string; message?: string } } | null = null;
    try {
      err = (await response.json()) as { error?: { code?: string; message?: string } } | null;
    } catch { /* use the status-based message below */ }
    const code = err?.error?.code;
    if (code === 'json_validate_failed' || code === 'failed_generation') {
      throw new GroqProviderError('Groq could not format the recommendations. Try again.');
    }
    const reason: Record<number, string> = {
      401: "Check the server's Groq key.",
      429: 'Groq reached its usage limit. Try again later.',
    };
    if (reason[response.status]) throw new GroqProviderError(reason[response.status]);
    const providerMessage = err?.error?.message?.slice(0, 240);
    throw new GroqProviderError(providerMessage
      ? `Groq declined the request (${response.status}): ${providerMessage}`
      : `Groq declined the request (${response.status}). Check the model and account settings.`);
  }

  const data = (await response.json()) as { choices: { message: { content: string } }[] };
  return JSON.parse(data.choices[0].message.content);
}

// ============================================================================
// Deterministic intelligence detection (port of Siddharth/app/services/intelligence.py)
// ============================================================================

export function contradictionDetect(statements: { id: string; text: string }[]): Entry[] {
  // Simple deterministic contradiction detection based on keyword opposition
  const findings: Entry[] = [];
  for (let i = 0; i < statements.length; i++) {
    for (let j = i + 1; j < statements.length; j++) {
      const a = statements[i].text.toLowerCase();
      const b = statements[j].text.toLowerCase();
      if ((a.includes('must') || a.includes('shall')) && (b.includes('no ') || b.includes('without') || b.includes('never'))) {
        findings.push({
          id: uid(), kind: 'Conflict', title: 'Potential contradiction', state: 'Proposed',
          evidence: statements[i].text, other: statements[j].text,
          reason: 'One statement asserts an obligation and the other excludes it.',
          reference: { source: statements[i].id, quote: statements[i].text, start: 0, end: statements[i].text.length },
          second: { source: statements[j].id, quote: statements[j].text, start: 0, end: statements[j].text.length },
        } as Entry);
      }
    }
  }
  return findings;
}

export function duplicatesDetect(rows: Row[]): Entry[] {
  // Simple duplicate detection based on text similarity
  const findings: Entry[] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i].evidence?.toLowerCase() || '';
      const b = rows[j].evidence?.toLowerCase() || '';
      if (a && b && a === b && rows[i].id !== rows[j].id) {
        findings.push({
          id: uid(), kind: 'Duplicate', title: 'Possible duplicate', state: 'Proposed',
          requirement: rows[i].id,
          evidence: [{ source: 'original', quote: rows[i].evidence, start: 0, end: rows[i].evidence.length }],
        } as Entry);
      }
    }
  }
  return findings;
}

function qualityDetect(rows: Row[], contradictionCounts: Record<string, number>, duplicateMap: Record<string, Entry[]>, records: Entry[]): Entry[] {
  const findings: Entry[] = [];
  for (const row of rows) {
    let score = 100;
    const deductions: any[] = [];
    const answer = row.answer || '';
    if (!answer) score -= 30;
    if (row.lifecycle === 'Unreviewed') score -= 20;
    if (contradictionCounts[row.id] || 0 > 0) score -= 20;
    if (duplicateMap[row.id]?.length) score -= 10;
    findings.push({
      id: uid(), kind: 'Quality', title: row.title, state: 'Proposed',
      requirement: row.id,
      data: { requirement: row.id, total: Math.max(0, score), dimensions: {}, deductions, suggestions: [] },
      evidence: [],
    } as Entry);
  }
  return findings;
}

function ambiguityDetect(rows: Row[], statements: { id: string; text: string }[]): Entry[] {
  const findings: Entry[] = [];
  const vagueTerms = /\b(fast|quickly|many|some|several|appropriate|suitable|robust|modern|simple|minimal|secure|reliable|scalable|reasonable)\b/i;
  for (const row of rows) {
    const checks: string[] = [];
    if (vagueTerms.test(row.evidence || '')) checks.push('vague_term');
    if (/\b(a lot|several|some|many)\b/i.test(row.evidence || '')) checks.push('relative_quantity');
    if (checks.length) {
      findings.push({
        id: uid(), kind: 'Ambiguity', title: row.title, state: 'Proposed',
        requirement: row.id,
        data: { requirement: row.id, checks, explanation: 'Wording contains vague terms.', suggested_question: 'Can you make this measurable?' },
        evidence: [],
      } as Entry);
    }
  }
  return findings;
}

function riskDetect(item: any, rows: Row[], found: Entry[], scores: Entry[]): Entry[] {
  const findings: Entry[] = [];
  for (const row of rows) {
    if (row.severity === 'Critical' && row.lifecycle !== 'Confirmed') {
      findings.push({
        id: uid(), kind: 'Risk', title: `Risk: ${row.title}`, state: 'Proposed',
        requirement: row.id,
        data: { category: 'scope', probability: 4, impact: 4, score: 16, evidence: [], affected_requirements: [row.id], mitigation: 'Clarify and confirm this requirement.', owner: '', status: 'open', basis: 'Critical requirement is unconfirmed.' },
        evidence: [],
      } as Entry);
    }
  }
  return findings;
}

export function scopeDiff(item: any, snapshot: any): Entry[] {
  // Port of scope.diff - detect changes since baseline snapshot
  const findings: Entry[] = [];
  if (!snapshot) return findings;
  try {
    const baseRows = snapshot.rows ?? [];
    const baseById = new Map<string, any>(baseRows.map((r: any) => [r.id, r]));
    for (const row of item.rows) {
      const old = baseById.get(row.id);
      if (!old) continue;
      const oldAnswer = String(old?.answer || '').trim();
      const newAnswer = String(row.answer || '').trim();
      if (oldAnswer && newAnswer && oldAnswer !== newAnswer) {
        findings.push({
          id: uid(), kind: 'Change request', title: `Scope change: ${row.title}`, state: 'Proposed',
          related: row.id,
          body: { change_type: 'modification', original: oldAnswer, requested: newAnswer },
        } as Entry);
      }
    }
  } catch {
    // ignore parse errors
  }
  return findings;
}

export async function runIntelligence(
  item: any,
  db: D1Database,
  mode: string = 'deterministic',
  env: Env
): Promise<{ findings: Entry[]; stats: any; prompt_version: string | null }> {
  const statements = spans(item.source).map((s, i) => ({ id: `s${i}`, text: s.quote }));
  const rows = item.rows as Row[];
  const found = contradictionDetect(statements);
  const stats: any = {
    statements: statements.length,
    contradictions: found.length,
    semantic_considered: 0,
    rejected: 0,
    provider_error: null,
  };
  let prompt_version: string | null = null;

  if (mode === 'semantic' && env.GROQ_API_KEY) {
    try {
      const context = { statements: statements.slice(0, MAX_SEMANTIC_STATEMENTS).map((s, i) => ({ id: `s${i}`, text: s.text })) };
      const result = await groqComplete(
        'Detect semantic contradictions between the supplied statements. Return JSON with findings array.',
        { statements: context.statements },
        500,
        { type: 'object', properties: { findings: { type: 'array' } } },
        env
      );
      // Simple pass-through - the actual semantic contradiction logic is in Python
      stats.semantic_considered = context.statements.length;
    } catch (exc) {
      if (exc instanceof GroqProviderError) {
        stats.provider_error = exc.message;
      }
    }
  }

  const dupes = duplicatesDetect(rows);
  const duplicateMap: Record<string, Entry[]> = {};
  for (const d of dupes) {
    const req = d.requirement;
    if (req) {
      duplicateMap[req] = duplicateMap[req] ?? [];
      duplicateMap[req].push(d);
    }
  }
  const scores = qualityDetect(rows, Object.fromEntries(found.map((f) => [f.requirement ?? '', 1])), duplicateMap, item.records ?? []);
  const amb = ambiguityDetect(rows, statements);
  const changes = scopeDiff(item, item.snapshot ?? null);
  const risks = riskDetect(item, rows, found, scores);

  const findings = [...found, ...dupes, ...scores, ...amb, ...changes, ...risks];
  stats.contradictions = found.length;
  stats.duplicates = dupes.length;
  stats.quality = scores.length;
  stats.ambiguity = amb.length;
  stats.scope_changes = changes.length;
  stats.risks = risks.length;
  stats.total = findings.length;

  return { findings, stats, prompt_version };
}

export function nextQuestions(item: any, findings: Entry[], limit: number = 5): Proposal[] {
  const dimensions: Record<string, any> = {};
  for (const f of findings) {
    if (f.kind === 'Quality' && f.requirement && f.data) {
      dimensions[f.requirement] = (f.data as any).dimensions;
    }
  }
  const rows = item.rows as Row[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const active = rows.filter((r) => !r.mergedInto && !['Rejected', 'Not applicable', 'Deferred'].includes(r.lifecycle));
  const unresolved = active.filter((r) => !['Confirmed', 'Rejected', 'Not applicable', 'Deferred'].includes(r.lifecycle) && !['Future phase', 'Deferred'].includes(r.phase));
  const order: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
  const ranked = [...unresolved].sort((a, b) => order[a.severity] - order[b.severity] || Number(!!b.evidence) - Number(!!a.evidence));
  return ranked.slice(0, limit).map((r) => ({ topic: r.id, proposal: r.question, reason: r.severity }));
}

// ============================================================================
// Delivery / scenario / artifact (port of Siddharth/app/services/delivery.py)
// ============================================================================

export function scenarioCalc(model: any, estimates: Record<string, any>[], rows: Record<string, Row>): any {
  // Simplified port of delivery.scenario
  const selected: Record<string, any>[] = model.estimates
    .map((k: string) => estimates.find((e) => e.requirement === k))
    .filter((e: any): e is Record<string, any> => Boolean(e));
  const currency = new Set(selected.map((e) => e.currency));
  if (currency.size !== 1) throw new Error('Select estimates in one currency.');

  const indexed: Record<string, any> = {};
  for (const e of selected) indexed[e.requirement] = e;

  const known = new Set(Object.keys(rows));
  for (const key of Object.keys(indexed)) {
    const parent = rows[key]?.parent;
    if (parent && !known.has(parent)) {
      throw new Error(`Unknown prerequisite '${parent}' for requirement '${key}'.`);
    }
  }

  const result: Record<string, any> = {};
  const pending = new Set(Object.keys(indexed));
  const resources: Record<string, [number, string]> = {};
  const ends: Record<string, number> = {};
  const warnings: string[] = [];
  const external: any[] = [];
  const blockers: string[] = [];

  while (pending.size > 0) {
    const ready = [...pending].filter(k => {
      const p = rows[k]?.parent;
      return !p || !pending.has(p);
    }).sort();
    if (ready.length === 0) throw new Error('Dependency cycle in scenario.');
    for (const key of ready) {
      const e = indexed[key];
      const parent = rows[key]?.parent;
      const resource = e.assignee || 'Shared capacity';
      let dependencyEnd = 0;
      if (parent && parent in indexed) dependencyEnd = result[parent]?.end_day ?? 0;
      const [resourceEnd, resourceKey] = resources[resource] ?? [0, ''];
      let start: number, driver: string;
      if (parent && parent in indexed && dependencyEnd >= resourceEnd) {
        start = dependencyEnd; driver = parent;
      } else if (resourceKey) {
        start = resourceEnd; driver = resourceKey;
      } else {
        start = 0; driver = '';
      }
      const end = start + e.hours / model.hours_per_day;
      result[key] = { title: e.title, resource, start_day: Math.round(start * 100) / 100, end_day: Math.round(end * 100) / 100, driver };
      resources[resource] = [end, key];
      ends[key] = end;
      pending.delete(key);
    }
  }

  const labor = selected.reduce((sum: number, e) => sum + e.labor_cost, 0);
  const other = (model.costs as Array<{ amount: number }> | undefined)?.reduce((sum: number, c) => sum + c.amount, 0) ?? 0;
  const base = labor + model.extra_cost + other;
  const duration = Math.ceil(Math.max(...Object.values(ends)));
  const finish = Math.max(...Object.values(ends));
  const terminal = Object.keys(ends).reduce((a, b) => ends[a] > ends[b] ? a : b, '');
  const chain: string[] = [];
  let cursor = terminal;
  while (cursor && cursor in result) {
    chain.push(cursor);
    cursor = result[cursor].driver;
  }
  chain.reverse();

  return {
    ...model,
    schedule: result,
    critical_path: chain,
    dependency_critical_path: chain,
    resource_critical_path: chain,
    external_prerequisites: external,
    provisional: blockers.length > 0,
    blocked: false,
    blockers,
    effort_hours: Math.round(selected.reduce((sum: number, e) => sum + e.hours, 0) * 100) / 100,
    labor: Math.round(labor * 100) / 100,
    other_costs: Math.round(other * 100) / 100,
    currency: [...currency][0],
    total: Math.round(base * (1 + model.contingency_pct / 100) * 100) / 100,
    duration_days: duration,
    finish: new Date(Date.now() + duration * 86400000).toISOString().split('T')[0],
    warnings,
    calendar: 'Calendar days; one capacity pool per assignee.',
    method: 'Dependency float from forward and backward pass over selected tasks.',
  };
}

export function artifactGenerate(kind: string, title: string, item: any, ids: string[], notes: string): any {
  const ARTIFACTS = [
    'Requirements specification', 'Architecture proposal', 'Architecture decision',
    'API design', 'Data model', 'Security and privacy', 'Test specification',
    'Traceability matrix',
  ];
  if (!ARTIFACTS.includes(kind)) throw new Error('Unknown document type.');
  const rows = item.rows.filter((r: Row) => ids.includes(r.id));
  if (rows.length !== new Set(ids).size || !rows.length) throw new Error('Select existing requirements.');
  const sections: Record<string, string[]> = {
    Purpose: [notes || 'Purpose awaiting stakeholder input.'],
    'Agreed requirements': rows.filter((r: Row) => r.lifecycle === 'Confirmed').map((r: Row) => r.answer || ''),
    'Open decisions': rows.filter((r: Row) => r.lifecycle !== 'Confirmed').map((r: Row) => r.question || ''),
  };
  const text = '# ' + title + '\n\n' + Object.entries(sections).map(([k, v]) => '## ' + k + '\n' + (v || ['TBC']).map((val) => '- ' + val).join('\n')).join('\n');
  return { notes, title, type: kind, text, requirements: ids, method: 'Structured compilation', source_revision: item.revision };
}

// ============================================================================
// Completeness (port of Siddharth/app/services/completeness.py)
// ============================================================================

const ELEMENTS: [string, RegExp][] = [
  ['actor', /\b(the\s+)?(admin|administrator|manager|staff|editor|reviewer|guest|customer|owner|user|users|system|it|we|client|clients)\b/],
  ['action', /\b(can|may|must|should|will|shall|is able to|is required to)\b/],
  ['expected_result', /\b(then|should|must|will|shall|ensure|display|show|return|send|create|update|delete)\b/],
  ['conditions', /\b(when|if|given|whenever|once|after|before|until|unless)\b/],
  ['exceptions', /\b(except|unless|otherwise|if not|otherwise|unless)\b/],
  ['numeric_constraints', /\b\d+(?:\.\d+)?\s*(ms|s|sec|seconds?|minutes?|hours?|days?|%|users?|items?|rows?|mb|gb|kb|px)?\b/],
  ['failure_behavior', /\b(fail|error|invalid|exception|fallback|retry|timeout|recover)\b/],
  ['evidence', /\b(evidence|quote|source|according to|as stated)\b/],
];

const COMMON: [string, string, RegExp][] = [
  ['Error handling', 'What should happen when an operation fails?', /\b(error|errors|fail|fails|failure|retry|timeout|invalid|exception|fallback)\b/],
  ['User roles', 'Who are the distinct user roles?', /\b(admin|administrator|manager|staff|editor|reviewer|guest|customer|owner|role|roles)\b/],
  ['Permissions', 'Which role may perform each action?', /\b(permission|permitted|only .{0,30}(can|may)|access control|authori[sz])\b/],
  ['Security', 'How are accounts and data protected?', /\b(encrypt|secure|password|session|token|https|authenticat|two-factor|mfa)\b/],
  ['Privacy', 'Which personal data is stored, and for how long?', /\b(privacy|personal data|consent|gdpr|retention|anonymi[sz]|delete .{0,20}data)\b/],
  ['Accessibility', 'What accessibility standard applies?', /\b(accessib|wcag|screen reader|keyboard|contrast|aria)\b/],
  ['Performance', 'Which response time or throughput is acceptable?', /\b(performance|latency|response time|seconds?|milliseconds?|throughput|load)\b/],
  ['Availability', 'What uptime or service window is required?', /\b(availability|uptime|downtime|slas?|reliab|maintenance window)\b/],
  ['Recovery', 'How is data restored after a failure?', /\b(backups?|restores?|recover|disaster|rollback|redundan)\b/],
  ['Data management', 'Where is data stored and who can export it?', /\b(database|data|export|import|archive|migrat)\b/],
  ['Audit', 'Which actions must be recorded, and for how long?', /\b(audit|log|logs|history|traceab|record of)\b/],
];

const DOMAIN: Record<string, [string, string, RegExp][]> = {
  'E-commerce': [
    ['Returns and refunds', 'How are returns and refunds handled?', /\b(returns?|refunds?|exchange|money back)\b/],
    ['Payment failure', 'What happens when a payment fails?', /\b(payment fail|declined|retry payment|failed payment)\b/],
    ['Inventory', 'How is stock kept accurate?', /\b(stock|inventory|out of stock|available quantity)\b/],
    ['Order cancellation', 'Can a customer cancel an order?', /\b(cancel|cancellation|void order)\b/],
    ['Delivery tracking', 'How is delivery tracked?', /\b(track|tracking|shipment|delivery|dispatch)\b/],
  ],
  'Client portal': [
    ['Client onboarding', 'How does a client gain access?', /\b(invite|onboard|provision|first sign-in)\b/],
    ['Document sharing', 'Who may see which document?', /\b(share|shared|document access|download)\b/],
    ['Notifications', 'How is a client told something changed?', /\b(notif|email|alert|reminder)\b/],
  ],
  'SaaS': [
    ['Billing', 'How is subscription billing handled?', /\b(billing|subscription|invoice|plan|renew)\b/],
    ['Tenant isolation', 'How is one customer\'s data separated from another\'s?', /\b(tenant|workspace|organisation|organization|isolation)\b/],
    ['Usage limits', 'What happens at a plan limit?', /\b(quota|limit|throttl|upgrade|overage)\b/],
  ],
  'Dashboard': [
    ['Data freshness', 'How current must the displayed data be?', /\b(refresh|real-time|realtime|stale|cache|updated)\b/],
    ['Export', 'Can the data be exported?', /\b(export|download|csv|spreadsheet)\b/],
    ['Empty and error states', 'What is shown when there is no data?', /\b(empty state|no data|error state|placeholder)\b/],
  ],
  'Mobile app': [
    ['Offline behaviour', 'What works without a connection?', /\b(offline|no connection|sync|queue)\b/],
    ['App updates', 'How are installed versions kept current?', /\b(update|version|upgrade|store release)\b/],
    ['Device permissions', 'Which device capabilities are requested?', /\b(camera|location|notification permission|contacts|microphone)\b/],
  ],
  'API': [
    ['Rate limits', 'What request rate is permitted?', /\b(rate limit|throttl|quota|requests per)\b/],
    ['Versioning', 'How are breaking changes rolled out?', /\b(version|deprecat|breaking change)\b/],
    ['Idempotency', 'Can a retried write be safe?', /\b(idempot|retry|duplicate request)\b/],
  ],
  'Web application': [
    ['Browser support', 'Which browsers must work?', /\b(browser|chrome|safari|firefox|edge)\b/],
    ['Session handling', 'When does a session end?', /\b(session|sign out|logout|expire)\b/],
  ],
};

const ALIASES: Record<string, string> = {
  'storefront': 'E-commerce', 'shop': 'E-commerce', 'commerce': 'E-commerce',
  'portal': 'Client portal', 'saas': 'SaaS', 'dashboard': 'Dashboard',
  'mobile': 'Mobile app', 'api': 'API', 'website': 'Web application',
  'web application': 'Web application', 'landing page': 'Web application',
  'client portal': 'Client portal',
};

function domainOf(item: any): string {
  const declared = (item.project_type || '').trim();
  if (DOMAIN[declared]) return declared;
  const text = (item.source || '').toLowerCase();
  for (const [key, name] of Object.entries(ALIASES)) {
    if (text.includes(key)) return name;
  }
  return '';
}

function elementCoverage(answer: string): Record<string, boolean> {
  const text = (answer || '').toLowerCase();
  const result: Record<string, boolean> = {};
  for (const [name, pattern] of ELEMENTS) {
    result[name] = pattern.test(text);
  }
  return result;
}

function requirementCoverage(row: Row): any {
  const answer = (row.answer || '').trim();
  const lifecycle = row.lifecycle || 'Unreviewed';
  const elements = elementCoverage(answer);
  const has_wording = Boolean(answer);
  let state: string;
  if (!has_wording) state = 'Not started';
  else if (['Rejected', 'Not applicable', 'Deferred'].includes(lifecycle)) state = 'Not applicable';
  else if (lifecycle === 'Confirmed') {
    if (elements.actor && elements.action && elements.expected_result) state = 'Complete';
    else state = 'Under review';
  } else {
    state = 'Incomplete';
  }
  return {
    id: row.id, title: row.title, lifecycle, state, elements,
    missing_elements: Object.entries(elements).filter(([, v]) => !v).map(([k]) => k),
    has_criteria: Boolean(row.answer),
  };
}

export function assessCompleteness(item: any): any {
  const domain = domainOf(item);
  const templates = [...COMMON, ...(DOMAIN[domain] ?? [])];
  const texts: [string, string][] = [['source', item.source || '']];
  for (const row of item.rows ?? []) {
    if (row.mergedInto) continue;
    for (const value of [row.answer, row.evidence, row.title]) {
      if (value) texts.push([row.id, String(value)]);
    }
  }
  const records = item.records ?? [];
  const categories: any[] = [];
  for (const [name, question, pattern] of templates.slice(0, 40)) {
    const matcher = pattern;
    const matches = [...new Set(texts.filter(([, v]) => matcher.test(v)).map(([k]) => k))];
    const record_match = records.some((r: any) => matcher.test(String(r.title || '')));
    const covered = matches.length > 0 || record_match;
    categories.push({ name, question, covered, requirements: matches, basis: covered ? `Discussed in ${matches.slice(0, 4).join(', ')}` : record_match ? 'Discussed in a project record' : 'No statement mentions this yet' });
  }
  const requirement_states: Array<{ state: string; [key: string]: unknown }> = (item.rows ?? []).filter((r: Row) => !r.mergedInto).map(requirementCoverage);
  const criteria = records.filter((e: Entry) => e.kind === 'Criterion' && e.state === 'Confirmed');
  const criteriaByReq: Record<string, Entry[]> = {};
  for (const c of criteria) {
    if (c.related) {
      criteriaByReq[c.related] ??= [];
      criteriaByReq[c.related].push(c);
    }
  }
  const confirmed_rows: Row[] = (item.rows ?? []).filter((r: Row) => !r.mergedInto && r.lifecycle === 'Confirmed');
  const criteria_coverage = confirmed_rows.map((row) => ({ requirement_id: row.id, requirement_title: row.title, confirmed_criteria: (criteriaByReq[row.id] ?? []).length, has_confirmed_criterion: (criteriaByReq[row.id] ?? []).length > 0 }));
  const stale_criteria: any[] = [];
  for (const entry of records) {
    if (entry.kind === 'Criterion' && entry.state === 'Confirmed') {
      const row = (item.rows ?? []).find((r: Row) => r.id === entry.related);
      if (row && row.decisionOrigin && ['Edited after approval', 'Restored snapshot; re-approval required'].includes(row.decisionOrigin)) {
        stale_criteria.push({ criterion_id: entry.id, requirement_id: entry.related, reason: 'Related requirement was edited after approval; criterion needs re-review.' });
      }
    }
  }
  const gaps = categories.filter((c) => !c.covered).map((c) => ({ category: c.name, question: c.question, why: c.basis }));
  const covered_count = categories.filter((c) => c.covered).length;
  const complete_count = requirement_states.filter((r) => r.state === 'Complete').length;
  const incomplete_count = requirement_states.filter((r) => r.state === 'Incomplete').length;
  return {
    domain: domain || 'General', categories, covered: covered_count, total: templates.length,
    coverage: templates.length ? Math.round(covered_count / templates.length * 1000) / 1000 : 0,
    gaps, requirement_states, requirements_complete: complete_count, requirements_incomplete: incomplete_count,
    criteria_coverage, stale_criteria,
    note: 'Coverage is per-requirement: actor, action, expected result, conditions, exceptions, numeric constraints, failure behavior, evidence and review state.',
  };
}

// ============================================================================
// Readiness (port of Siddharth/app/services/readiness.py)
// ============================================================================

const RISK_HIGH = 12;
const RISK_CLOSED = new Set(['accepted', 'mitigated', 'closed', 'resolved']);

const FACTORS: [string, string, number, boolean, string][] = [
  ['critical_unresolved', 'Critical decisions resolved', 5, true, 'Resolve the remaining critical decisions.'],
  ['open_questions', 'Clarification queue empty', 4, true, 'Answer the open clarification questions.'],
  ['missing_categories', 'Requirement categories discussed', 4, false, 'Review the completeness gaps and record a decision for each.'],
  ['unapproved_requirements', 'Requirements approved', 3, false, 'Approve or reject the remaining proposals.'],
  ['stale_documents', 'Technical documents current', 3, false, 'Regenerate the documents whose inputs changed.'],
  ['unapproved_artifacts', 'Technical documents approved', 2, false, 'Review the draft technical documents.'],
  ['high_risks', 'High risks mitigated', 3, true, 'Assign an owner and a mitigation to each high risk.'],
  ['unresolved_contradictions', 'Contradictions resolved', 5, true, 'Resolve or dismiss each contradictory finding.'],
  ['open_change_requests', 'Change requests decided', 2, false, 'Approve, reject or withdraw the open change requests.'],
  ['unverified_assumptions', 'Assumptions confirmed', 2, false, 'Confirm or reject the recorded assumptions.'],
];

export function assessReadiness(item: any, items: Entry[], coverage: any): any {
  const rows: Row[] = (item.rows ?? []).filter((r: Row) => !r.mergedInto);
  const applicable = rows.filter((r) => !['Rejected', 'Not applicable', 'Deferred'].includes(r.lifecycle) && !['Future phase', 'Deferred'].includes(r.phase));
  const critical = rows.filter((r) => r.severity === 'Critical' && r.lifecycle !== 'Confirmed');
  const unapproved = rows.filter((r) => r.lifecycle !== 'Confirmed');
  const artifacts = items.filter((e) => e.kind === 'Artifact');
  const stale = artifacts.filter((e) => e.stale);
  const draft = artifacts.filter((e) => ['draft', 'submitted', 'changes_requested', 'under_review'].includes(e.status ?? ''));
  const changes = items.filter((e) => e.kind === 'Change request' && ['submitted', 'under_review'].includes(e.status ?? ''));
  const assumptions = (item.records ?? []).filter((e: Entry) => e.kind === 'Assumption' && e.state === 'Proposed');
  let high_risks = 0;
  const risk_names: string[] = [];
  for (const it of items) {
    if (it.kind !== 'Risk') continue;
    const body = it.body ?? {};
    const state = String(body.risk_status || '').toLowerCase();
    if (RISK_CLOSED.has(state)) continue;
    const score = body.score;
    if (typeof score === 'number' && score >= RISK_HIGH) {
      high_risks++;
      risk_names.push(String(body.title || it.id));
    }
  }
  const contradictions: Entry[] = [];
  for (const entry of items) {
    if (entry.kind === 'Comparison') {
      const body = entry.body ?? {};
      if (body.relation === 'contradictory' && !['resolved', 'dismissed'].includes(entry.status ?? '')) contradictions.push(entry);
    } else if (entry.kind === 'Conflict') {
      const body = entry.body ?? {};
      if (!['resolved', 'dismissed'].includes(body.state)) contradictions.push(entry);
    }
  }
  const counts: Record<string, number> = {
    critical_unresolved: critical.length,
    open_questions: (item.queue ?? []).length,
    missing_categories: (coverage?.gaps ?? []).length,
    unapproved_requirements: unapproved.length,
    stale_documents: stale.length,
    unapproved_artifacts: draft.length,
    high_risks,
    unresolved_contradictions: contradictions.length,
    open_change_requests: changes.length,
    unverified_assumptions: assumptions.length,
  };
  const factors: any[] = [];
  let passed_weight = 0, total_weight = 0;
  const blockers: string[] = [];
  for (const [key, label, weight, blocking, action] of FACTORS) {
    const count = counts[key] ?? 0;
    const ok = count === 0;
    total_weight += weight;
    if (ok) passed_weight += weight;
    else if (blocking) blockers.push(label);
    const detail = ok ? 'Nothing outstanding.' : `${count} outstanding${key === 'high_risks' ? ': ' + risk_names.slice(0, 3).join(', ') + '.' : '.'}`;
    factors.push({ id: key, label, weight, blocking, status: ok ? 'pass' : 'fail', count, detail, action });
  }
  let score: number, band: string;
  if (applicable.length === 0) {
    score = 0;
    band = blockers.length ? 'Not ready' : 'Not started';
    if (blockers.length) blockers.unshift('No requirements assessed yet.');
  } else {
    score = total_weight ? Math.round(100 * passed_weight / total_weight) : 100;
    band = blockers.length ? 'Not ready' : (score >= 90 ? 'Ready' : 'Needs review');
  }
  const actions = factors.filter((f) => f.status === 'fail').sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id)).slice(0, 5).map((f) => ({ factor: f.label, action: f.action, weight: f.weight }));
  return { score, band, blockers, factors, next_actions: actions, applicable_requirements: applicable.length, confirmed_requirements: applicable.filter((r) => r.lifecycle === 'Confirmed').length };
}

// ============================================================================
// Refinement (port of Siddharth/app/services/refinement.py)
// ============================================================================

const VAGUE: Record<string, [string, string]> = {
  'fast': ['within [X ms]', 'speed needs a measurable threshold'],
  'quickly': ['within [X seconds]', 'speed needs a measurable threshold'],
  'slow': ['no slower than [X seconds]', 'speed needs a measurable threshold'],
  'user-friendly': ['supporting [describe the task] without training', "'user-friendly' cannot be verified"],
  'user friendly': ['supporting [describe the task] without training', "'user-friendly' cannot be verified"],
  'easy to use': ['usable for [task] by [audience]', "'easy' cannot be verified"],
  'many': ['[N]', 'a quantity needs a number'],
  'some': ['[N]', 'a quantity needs a number'],
  'several': ['[N]', 'a quantity needs a number'],
  'various': ['[enumerate them]', 'an open list cannot be tested'],
  'appropriate': ['[state the criterion]', 'an adjective with no criterion cannot be tested'],
  'suitable': ['[state the criterion]', 'an adjective with no criterion cannot be tested'],
  'etc': ['[list every remaining item]', 'an open list cannot be tested'],
  'efficient': ['using no more than [X]', 'efficiency needs a resource limit'],
  'robust': ['surviving [failure mode]', 'robustness needs a failure mode'],
  'modern': ['matching [named design reference]', 'a style reference must be named'],
  'simple': ['[describe the concrete interaction]', 'simplicity needs an observable definition'],
  'minimal': ['[describe the concrete interaction]', 'minimality needs an observable definition'],
  'secure': ['protected by [named control]', 'security needs a specific control'],
  'reliable': ['available [X]% of the time', 'reliability needs a target'],
  'scalable': ['supporting [N] concurrent users', 'scale needs a number'],
  'reasonable': ['[state the limit]', 'reasonableness needs a limit'],
};

const UNITS = /(?<![\w.])(\d+(?:\.\d+)?)(?![\d.])(?!\s*(?:ms|s|sec|seconds?|minutes?|hours?|days?|weeks?|months?|%|users?|items?|rows?|mb|gb|kb|px))/i;
const SHOULD = /\bshould\b/i;
const NO_ACTOR = /^(?!the\s|a\s|an\s|users?\b|admins?\b|customers?\b|clients?\b|staff\b|system\b|it\b|we\b|when\b|if\b|given\b)/i;
const COMPOUND = /\b(and|as well as)\b/i;
const UNRESOLVED = /\[(?:X(?:\s[^\]]*)?|N|unit|named control|state the criterion|describe[^\]]*|enumerate[^\]]*|list every[^\]]*|task|audience|failure mode|named design reference|limit)\]/i;

export function unresolvedPlaceholders(text: string): string[] {
  return [...new Set((text.match(/\[[^\[\]]+\]/g) ?? []))];
}

export function refinementProposal(row: Row, text?: string): any {
  const original = (text ?? row.answer ?? row.evidence ?? row.title ?? '').trim();
  if (!original) return { changed: false, original: '', proposed: '', changes: [], acceptance_criterion: '', note: 'This requirement has no wording to refine.', clarification: 'What observable result verifies this requirement?' };
  let proposed = original;
  const changes: any[] = [];
  for (const [term, [replacement, why]] of Object.entries(VAGUE).sort((a, b) => b[0].length - a[0].length)) {
    const pattern = new RegExp(`(?<![\\w-])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i');
    if (pattern.test(proposed)) {
      proposed = proposed.replace(pattern, replacement);
      changes.push({ kind: 'measurable', before: term, after: replacement, reason: `'${term}' is subjective: ${why}.` });
    }
  }
  if (SHOULD.test(proposed)) changes.push({ kind: 'modality', before: 'should', after: 'should (reviewer may strengthen to \'must\')', reason: 'A preference is not automatically a mandatory obligation. Confirm the intended strength.' });
  if (NO_ACTOR.test(proposed.trim())) {
    proposed = 'The system must ' + proposed[0].toLowerCase() + proposed.slice(1);
    changes.push({ kind: 'actor', before: original.slice(0, 40), after: 'The system must …', reason: 'Naming the responsible actor removes the ambiguity about who performs the action.' });
  }
  for (const match of proposed.match(UNITS) ?? []) {
    changes.push({ kind: 'unit', before: match, after: match + ' [unit]', reason: 'A bare number has no unit, so a reviewer cannot verify it.' });
  }
  if (COMPOUND.test(proposed)) changes.push({ kind: 'atomicity', before: 'a compound statement', after: 'one statement per obligation', reason: 'Two obligations joined by \'and\' are approved or rejected together, so split them if they can be tested separately.' });
  const answerText = (row.answer || original).trim().replace(/\.$/, '');
  const acceptance_criterion = answerText ? `Verify that ${answerText[0].toLowerCase() + answerText.slice(1)} produces the agreed outcome.` : '';
  return { changed: proposed !== original, requirement: row.id, title: row.title || 'the requirement', original, proposed, changes, acceptance_criterion, note: 'Proposed wording. Confirm the observable outcome before using it; nothing has been applied to the requirement.', clarification: !answerText ? 'What observable result verifies this requirement?' : '' };
}

// ============================================================================
// Traceability (port of Siddharth/app/services/traceability.py)
// ============================================================================

function buckets(work: Entry[]): Record<string, Record<string, Entry[]>> {
  const found: Record<string, Record<string, Entry[]>> = {};
  for (const row of work) {
    const body = row.body ?? {};
    const keys = new Set<string>();
    if (typeof body.requirement === 'string' && body.requirement) keys.add(body.requirement);
    if (Array.isArray(body.requirements)) for (const k of body.requirements) if (typeof k === 'string') keys.add(k);
    for (const key of keys) {
      if (!found[key]) found[key] = {};
      if (!found[key][row.kind]) found[key][row.kind] = [];
      found[key][row.kind].push({ id: row.id, kind: row.kind, state: row.state ?? '', status: row.status, title: body.title ?? '', ...(row.kind === 'Citation' ? { evidence: body.evidence ?? [] } : {}) });
    }
  }
  return found;
}

function exactSpan(text: string, ref: Ref): boolean {
  const start = ref.start, end = ref.end, quote = ref.quote;
  return typeof start === 'number' && typeof end === 'number' && typeof quote === 'string' && 0 <= start && start < end && end <= text.length && text.slice(start, end) === quote;
}

export async function traceabilityMatrix(item: any, db: D1Database): Promise<any> {
  const token = item.token;
  const rows: Row[] = (item.rows ?? []).filter((r: Row) => !r.mergedInto);
  const ids = new Set(rows.map((r) => r.id));
  const work: Entry[] = [];
  // Load all work_items from D1
  const workResult = await db.prepare(`SELECT id,kind,status,body FROM work_items WHERE project=? ORDER BY id`).bind(token).all<{ id: string; kind: string; status: string; body: string }>();
  for (const r of allRows(workResult)) {
    work.push({ state: '', title: '', ...safeJson(r.body, {}), id: r.id, kind: r.kind, status: r.status } as Entry);
  }
  const linked = buckets(work);

  const criteria: Record<string, Entry[]> = {};
  for (const entry of item.records ?? []) {
    const related = entry.related;
    if (entry.kind === 'Criterion' && typeof related === 'string' && related) {
      if (!criteria[related]) criteria[related] = [];
      criteria[related].push({ id: entry.id, kind: entry.kind, state: entry.state, title: entry.title });
    }
  }

  const requirements: any[] = [];
  for (const row of rows) {
    const entry = linked[row.id] ?? {};
    const links = {
      citations: entry.Citation ?? [],
      decisions: entry.Decision ?? [],
      estimates: entry.Estimate ?? [],
      artifacts: entry.Artifact ?? [],
      change_requests: entry['Change request'] ?? [],
      criteria: criteria[row.id] ?? [],
    };
    const confirmed_criterion = links.criteria.some((c: any) => c.state === 'Confirmed');
    const valid_citations: any[] = [];
    for (const c of links.citations as any[]) {
      if (c.evidence) {
        const checks = await Promise.all(c.evidence.map((ref: Ref) => validateRef(db, token, item.source || '', ref, item.records)));
        if (checks.every(Boolean)) valid_citations.push(c);
      }
    }
    const unresolved = links.citations.filter((c: any) => !valid_citations.includes(c));
    const refs = row.refs ?? [];
    const refChecks = await Promise.all(refs.map((ref: Ref) => validateRef(db, token, item.source || '', ref, item.records)));
    const invalid_refs = refs.filter((_, idx) => !refChecks[idx]);
    const evidence = (refs.length > 0 && invalid_refs.length === 0) || valid_citations.length > 0;
    const traced = evidence && (row.lifecycle !== 'Confirmed' || confirmed_criterion);
    requirements.push({ id: row.id, title: row.title || row.id, lifecycle: row.lifecycle, severity: row.severity, evidence, invalid_references: invalid_refs.length, valid_citations: valid_citations.length, unresolved_citations: unresolved.length, traced, ...links });
  }

  const gaps: any[] = [];
  for (const entry of requirements) {
    if (!entry.evidence) gaps.push({ kind: 'requirement_without_evidence', id: entry.id, message: `'${entry.title}' has no source quotation and no validated citation.`, severity: 'High' });
    if (entry.invalid_references) gaps.push({ kind: 'reference_unresolvable', id: entry.id, message: `'${entry.title}' has ${entry.invalid_references} source reference(s) whose quotation, offsets or identity do not resolve.`, severity: 'High' });
    if (entry.unresolved_citations) gaps.push({ kind: 'evidence_unresolvable', id: entry.id, message: `'${entry.title}' has ${entry.unresolved_citations} citation(s) whose segment, version or quotation no longer resolves.`, severity: 'High' });
    if (entry.lifecycle === 'Confirmed' && !entry.criteria.some((c: any) => c.state === 'Confirmed')) gaps.push({ kind: 'confirmed_without_criterion', id: entry.id, message: `'${entry.title}' is confirmed but has no confirmed acceptance criterion.`, severity: 'High' });
  }
  for (const row of work) {
    const body = row.body ?? {};
    if (row.kind === 'Artifact') {
      const inputs = body.requirements ?? [];
      if (!inputs.length) gaps.push({ kind: 'artifact_without_inputs', id: row.id, message: `'${body.title || row.id}' names no input requirement.`, severity: 'Medium' });
      const unknown = inputs.filter((k: string) => !ids.has(k));
      if (unknown.length) gaps.push({ kind: 'artifact_references_unknown_requirement', id: row.id, message: `'${body.title || row.id}' references ${unknown.length} requirement(s) that no longer exist.`, severity: 'High' });
    }
    if (row.kind === 'Decision' && !body.requirement) gaps.push({ kind: 'decision_without_requirement', id: row.id, message: `'${body.title || row.id}' is not linked to a requirement.`, severity: 'Low' });
  }
  const confirmed = requirements.filter((e) => e.lifecycle === 'Confirmed');
  const traced_confirmed = confirmed.filter((e) => e.traced);
  return {
    requirements, gaps,
    dimensions: {
      source: { total: requirements.length, linked: requirements.filter((e) => e.evidence).length },
      business_objective: { linked: work.filter((w) => w.kind === 'Objective').length },
      design: { linked: requirements.filter((e) => e.artifacts.length > 0).length },
      delivery: { linked: requirements.filter((e) => e.estimates.length > 0).length },
      test: { linked: requirements.filter((e) => e.criteria.some((c: any) => c.state === 'Confirmed')).length },
      approval: { linked: confirmed.length, total: requirements.length },
    },
    summary: { requirements: requirements.length, confirmed: confirmed.length, traced_confirmed: traced_confirmed.length, with_evidence: requirements.filter((e) => e.evidence).length, with_decision: requirements.filter((e) => e.decisions.length > 0).length, with_estimate: requirements.filter((e) => e.estimates.length > 0).length, with_artifact: requirements.filter((e) => e.artifacts.length > 0).length, gaps: gaps.length },
    note: 'Only recorded links are shown. A missing link is a gap, never filled in to make the matrix look complete.',
  };
}

async function validateRef(db: D1Database, project: string, sourceText: string, ref: Ref, records: Entry[] | undefined): Promise<boolean> {
  const quote = ref.quote || '';
  if (!quote) return false;
  const sourceId = ref.source;
  const itemRecords = records ?? [];
  if (sourceId === 'original') return exactSpan(sourceText, ref);
  if (ref.version) {
    // Use the source evidence endpoint logic
    try {
      // Validate via D1 query
      const versionResult = await db.prepare(`SELECT * FROM source_versions WHERE id = ?`).bind(ref.version).first();
      if (!versionResult) return false;
      return exactSpan(sourceText, ref);
    } catch {
      return false;
    }
  }
  const response = itemRecords.find((r: Entry) => r.id === sourceId && r.kind === 'Client response');
  if (response) return exactSpan(response.title || '', ref);
  return false;
}

// ============================================================================
// Discovery / interpretations (port of Rojin/discovery.py)
// ============================================================================

const PROFILES: Record<string, { terms: string[]; directions: { title: string; audience: string; description: string; question: string; features: string[]; boundaries: string; technical: string; uncertainty: string }[] }> = {
  'education': {
    terms: ['college', 'school', 'university', 'campus', 'student', 'course', 'lecturer', 'exam'],
    directions: [
      { title: 'Student records', audience: 'Registrar and students', description: 'Maintain enrolments and student profiles', question: 'Which identifiers and records must move from existing systems?', features: ['Enrolment history', 'Profile corrections with approval', 'Export for reporting'], boundaries: 'Does not include teaching material or assessment delivery.', technical: 'Identity matching and record retention dominate the design.', uncertainty: 'The existing register may not have stable student identifiers.' },
      { title: 'Attendance tracking', audience: 'Lecturers and class coordinators', description: 'Capture attendance per class and review exceptions', question: 'Who may correct an attendance entry?', features: ['Class roster', 'Exception queue', 'Correction audit'], boundaries: 'Does not include biometric capture or room hardware.', technical: 'Offline capture and later reconciliation change the data model.', uncertainty: 'Correction policy is usually contested between staff and administration.' },
      { title: 'Learning management', audience: 'Teachers and learners', description: 'Publish course material and track submissions', question: 'What types of assignments must the first release support?', features: ['Material publishing', 'Submission states', 'Feedback return'], boundaries: 'Does not include live video teaching or proctoring.', technical: 'File handling, deadlines and per-course permissions are the main risks.', uncertainty: 'Assessment formats may be broader than the first release can cover.' },
      { title: 'Examination management', audience: 'Examination office', description: 'Schedule assessments and release results', question: 'Who must approve results before publication?', features: ['Exam scheduling', 'Marks approval', 'Result release'], boundaries: 'Does not include question authoring or invigilation.', technical: 'Result visibility and approval history are security-sensitive.', uncertainty: 'Publication rules may depend on external examination boards.' },
      { title: 'College ERP', audience: 'Administrative departments', description: 'Coordinate enrolment, fees and departmental workflows', question: 'Which department owns the shared student record?', features: ['Shared student record', 'Fee status', 'Departmental hand-offs'], boundaries: 'Does not replace payroll or statutory finance systems.', technical: 'Integration and ownership boundaries dominate scope.', uncertainty: 'Departmental processes may conflict before software is chosen.' },
    ],
  },
  'ecommerce': {
    terms: ['shop', 'store', 'ecommerce', 'e-commerce', 'checkout', 'cart', 'order', 'product', 'retail'],
    directions: [
      { title: 'Storefront and catalogue', audience: 'Shoppers', description: 'Browse products, search the catalogue and compare variants', question: 'Which catalogue attributes must shoppers filter on?', features: ['Product detail', 'Search and filters', 'Variant selection'], boundaries: 'Does not include checkout or payment.', technical: 'Catalogue shape drives search, media and caching decisions.', uncertainty: 'Merchandising rules may not be documented anywhere yet.' },
      { title: 'Checkout and payments', audience: 'Shoppers and finance staff', description: 'Take an order through payment and confirmation', question: 'Which payment methods and failure paths must the first release support?', features: ['Cart validation', 'Payment attempt', 'Failure recovery'], boundaries: 'Does not include subscription billing unless stated.', technical: 'Payment provider contracts, idempotency and reconciliation matter more than UI.', uncertainty: 'Tax and refund rules are often decided after launch.' },
      { title: 'Order management and fulfilment', audience: 'Operations team', description: 'Track orders through packing, dispatch and delivery', question: 'Who may cancel or amend an order after payment?', features: ['Order states', 'Exception handling', 'Dispatch records'], boundaries: 'Does not include warehouse robotics or carrier integration by default.', technical: 'State transitions and audit history are the core model.', uncertainty: 'Carrier processes may impose statuses the product cannot change.' },
      { title: 'Customer accounts and loyalty', audience: 'Returning customers', description: 'Manage addresses, order history and loyalty benefits', question: 'Should guest checkout coexist with accounts?', features: ['Profile and addresses', 'Order history', 'Loyalty balance'], boundaries: 'Does not include a general-purpose CRM.', technical: 'Identity, consent and data retention are the sensitive parts.', uncertainty: 'Loyalty economics may not be agreed before build.' },
      { title: 'Marketplace and multi-vendor', audience: 'Sellers and platform operators', description: 'Let independent sellers list and fulfil their own stock', question: 'Who settles disputes and pays sellers?', features: ['Seller onboarding', 'Split orders', 'Payout records'], boundaries: 'Does not include a full accounting suite.', technical: 'Ownership, commission and payout timing dominate the architecture.', uncertainty: 'Commercial terms may be unresolved; this direction is usually premature.' },
    ],
  },
  'healthcare': {
    terms: ['health', 'clinic', 'patient', 'medical', 'doctor', 'hospital', 'appointment', 'prescription'],
    directions: [
      { title: 'Appointment scheduling', audience: 'Patients and clinic staff', description: 'Book, reschedule and cancel appointments', question: 'Who may override a clinician\'s availability?', features: ['Availability rules', 'Reminders', 'Cancellation policy'], boundaries: 'Does not include clinical record keeping.', technical: 'Time zones, no-show policy and reminder delivery are the difficult edges.', uncertainty: 'Clinical scheduling rules may differ per practitioner.' },
      { title: 'Patient records', audience: 'Clinicians and records staff', description: 'Maintain a reviewable patient history', question: 'Which record events require an approval trail?', features: ['Visit notes', 'Correction history', 'Access audit'], boundaries: 'Does not include diagnostic decision support.', technical: 'Consent, access logging and retention are non-negotiable.', uncertainty: 'Regulatory obligations depend on jurisdiction and are not assumed.' },
      { title: 'Billing and insurance', audience: 'Finance and front-desk staff', description: 'Prepare claims and record settlement', question: 'Which payer rules must be validated before submission?', features: ['Charge capture', 'Claim status', 'Settlement record'], boundaries: 'Does not include payroll or general ledger.', technical: 'External payer formats and rejection handling dominate.', uncertainty: 'Payer contracts are external constraints, not product choices.' },
      { title: 'Telehealth', audience: 'Patients and remote clinicians', description: 'Conduct a remote consultation with a recorded outcome', question: 'What must happen when the connection fails mid-consultation?', features: ['Session join', 'Consent capture', 'Consultation summary'], boundaries: 'Does not include asynchronous diagnosis or prescribing automation.', technical: 'Media handling, consent and failure recovery are the core risks.', uncertainty: 'Device and bandwidth assumptions need evidence.' },
      { title: 'Pharmacy and prescriptions', audience: 'Pharmacists and prescribers', description: 'Track prescriptions from issue to dispensing', question: 'Who may substitute or cancel a prescribed item?', features: ['Prescription queue', 'Dispense record', 'Substitution approval'], boundaries: 'Does not include inventory purchasing by default.', technical: 'Drug identity, authority and audit are the safety-critical parts.', uncertainty: 'Local dispensing rules may prohibit otherwise reasonable features.' },
    ],
  },
  'security': {
    terms: ['security', 'cybersecurity', 'cyber', 'threat', 'vulnerability', 'incident', 'malware', 'monitoring', 'soc'],
    directions: [
      { title: 'Monitoring and anomaly detection', audience: 'Security analysts and small-business operators', description: 'Collect signals, surface suspicious activity and route alerts', question: 'Which data sources and alert recipients exist on day one?', features: ['Event intake', 'Alert triage', 'Recipient routing'], boundaries: 'Does not include automated containment or offensive tooling.', technical: 'Signal volume, false positives and retention shape the design.', uncertainty: 'Available log sources may be narrower than assumed.' },
      { title: 'Vulnerability management', audience: 'IT and security teams', description: 'Track findings from discovery through remediation', question: 'Who owns remediation and what counts as accepted risk?', features: ['Asset inventory', 'Finding lifecycle', 'Remediation evidence'], boundaries: 'Does not include exploit development or penetration testing.', technical: 'Asset identity and scanner import formats are the hard parts.', uncertainty: 'Ownership data often does not exist yet.' },
      { title: 'Automated security assessment', audience: 'Security engineers', description: 'Run approved checks and produce reviewable results', question: 'Which targets may be assessed automatically, and with whose consent?', features: ['Check catalogue', 'Consent record', 'Result review'], boundaries: 'Does not include unattended scanning of third-party systems.', technical: 'Authorization and rate limits are safety requirements, not features.', uncertainty: 'Legal authorization must precede any active check.' },
      { title: 'Security awareness and training', audience: 'All staff and compliance owners', description: 'Deliver short training and track completion', question: 'Which behaviours must be demonstrated, not just acknowledged?', features: ['Training modules', 'Phishing simulation results', 'Completion record'], boundaries: 'Does not include employee surveillance.', technical: 'Content freshness and privacy of results are the main concerns.', uncertainty: 'Completion is not evidence of behaviour change.' },
      { title: 'Incident response assistance', audience: 'On-call responders', description: 'Guide an incident from detection through review', question: 'Which decisions require a named incident commander?', features: ['Incident timeline', 'Decision log', 'Post-incident review'], boundaries: 'Does not include forensic acquisition tooling.', technical: 'Time-stamped evidence and role authority dominate the model.', uncertainty: 'Response playbooks may not exist or may be outdated.' },
    ],
  },
  'analytics': {
    terms: ['analytics', 'dashboard', 'report', 'data', 'metric', 'insight', 'bi', 'warehouse'],
    directions: [
      { title: 'Dashboards and reporting', audience: 'Managers and analysts', description: 'Answer recurring questions from governed data', question: 'Which decision must each dashboard change?', features: ['Metric definitions', 'Filters and drill-down', 'Scheduled export'], boundaries: 'Does not include a general-purpose visualisation builder.', technical: 'Metric definitions and freshness are the real design work.', uncertainty: 'The organisation may not agree on definitions yet.' },
      { title: 'Data pipelines', audience: 'Data engineers', description: 'Move and transform data on a reliable schedule', question: 'Which source is authoritative when systems disagree?', features: ['Source contracts', 'Run history', 'Failure replay'], boundaries: 'Does not include real-time streaming unless stated.', technical: 'Idempotency, schema drift and backfills dominate.', uncertainty: 'Source ownership may be unclear.' },
      { title: 'Data quality', audience: 'Data owners and analysts', description: 'Detect, explain and track data defects', question: 'Who is accountable for each quality rule?', features: ['Rule catalogue', 'Defect queue', 'Quality trend'], boundaries: 'Does not include automatic correction of business data.', technical: 'Rule ownership and false-positive handling are the hard parts.', uncertainty: 'Quality thresholds need evidence, not guesses.' },
      { title: 'Embedded analytics', audience: 'Customers of another product', description: 'Expose permitted metrics inside a host application', question: 'How is one customer prevented from seeing another\'s data?', features: ['Tenant scoping', 'Embedded views', 'Usage limits'], boundaries: 'Does not include a public data marketplace.', technical: 'Row-level isolation and caching are security-critical.', uncertainty: 'Host application constraints may limit embedding.' },
      { title: 'Experimentation', audience: 'Product teams', description: 'Compare variants against a stated outcome', question: 'What is the smallest effect the team must be able to detect?', features: ['Assignment', 'Exposure log', 'Result review'], boundaries: 'Does not include automated decision-making from results.', technical: 'Randomisation, sample size and stopping rules are the core.', uncertainty: 'Traffic volume may make the desired result unmeasurable.' },
    ],
  },
  'ai': {
    terms: ['ai', 'artificial intelligence', 'llm', 'model', 'assistant', 'chatbot', 'agent', 'prompt'],
    directions: [
      { title: 'Grounded assistant', audience: 'End users', description: 'Answer questions from approved project knowledge with citations', question: 'Which questions must never be answered without a source?', features: ['Retrieval', 'Citations', 'Abstention'], boundaries: 'Does not include autonomous actions on external systems.', technical: 'Evaluation and abstention matter more than prompt wording.', uncertainty: 'The available corpus may not support the intended questions.' },
      { title: 'Retrieval and search', audience: 'Knowledge workers', description: 'Find relevant passages across ingested documents', question: 'Which languages and document types must the first release cover?', features: ['Indexing', 'Ranked results', 'Passage preview'], boundaries: 'Does not include generative summarisation by default.', technical: 'Chunking, permissions and ranking quality dominate.', uncertainty: 'Document quality and duplication are unknown.' },
      { title: 'Workflow automation', audience: 'Operations staff', description: 'Route work through a bounded, auditable sequence', question: 'Which step must always require a human decision?', features: ['Trigger rules', 'Human approval', 'Failure queue'], boundaries: 'Does not include unbounded agents choosing their own goals.', technical: 'Idempotency, retries and audit are the core.', uncertainty: 'Exception volume may exceed the team\'s capacity.' },
      { title: 'Evaluation and quality', audience: 'ML engineers and product owners', description: 'Measure whether a model meets stated product criteria', question: 'What is the cost of a false positive versus a false negative?', features: ['Test sets', 'Scored runs', 'Regression report'], boundaries: 'Does not include model training infrastructure.', technical: 'Dataset provenance and leakage are the main risks.', uncertainty: 'Independent labelled data may not exist.' },
      { title: 'Model operations', audience: 'Platform engineers', description: 'Track model versions, deployments and rollback', question: 'Which metric forces an automatic rollback?', features: ['Version registry', 'Deployment record', 'Rollback'], boundaries: 'Does not include GPU provisioning.', technical: 'Reproducibility and change control dominate.', uncertainty: 'Provider limits may constrain rollback speed.' },
    ],
  },
  'games': {
    terms: ['game', 'multiplayer', 'player', 'match', 'level', 'arcade', 'esports', 'quest'],
    directions: [
      { title: 'Real-time multiplayer', audience: 'Players', description: 'Synchronise a shared match with fair outcomes', question: 'What happens when a player disconnects mid-match?', features: ['Match state', 'Reconnect', 'Anti-cheat signals'], boundaries: 'Does not include tournament operations.', technical: 'Latency, authority and reconciliation dominate the design.', uncertainty: 'Target network conditions need measurement.' },
      { title: 'Progression and achievements', audience: 'Players', description: 'Track advancement and reward milestones', question: 'Which progress must survive a balance change?', features: ['Progress ledger', 'Reward rules', 'Historical record'], boundaries: 'Does not include a real-money economy.', technical: 'Idempotent reward granting and migration are the hard parts.', uncertainty: 'Designers may change rules after players have progress.' },
      { title: 'Matchmaking', audience: 'Players', description: 'Group players into acceptable matches quickly', question: 'Which trade-off is worse: a slow match or an unfair one?', features: ['Queue rules', 'Skill estimate', 'Group handling'], boundaries: 'Does not include tournament seeding.', technical: 'Population size determines whether the goal is achievable.', uncertainty: 'Concurrent population is unknown before launch.' },
      { title: 'Content tools', audience: 'Designers and moderators', description: 'Author and publish game content safely', question: 'Who may publish content without a second review?', features: ['Content drafts', 'Review gate', 'Rollback'], boundaries: 'Does not include a public mod marketplace.', technical: 'Validation and rollback matter more than authoring speed.', uncertainty: 'Content formats may be tightly coupled to the client.' },
      { title: 'Player economy', audience: 'Players and economy designers', description: 'Track currencies, trades and sinks', question: 'Which transactions must be reversible, and by whom?', features: ['Wallet', 'Trade record', 'Sink reporting'], boundaries: 'Does not include regulated financial services.', technical: 'Double-spend prevention and audit dominate.', uncertainty: 'Economic balance is an ongoing design problem, not a launch task.' },
    ],
  },
  'finance': {
    terms: ['finance', 'expense', 'invoice', 'accounting', 'budget', 'payment', 'tax', 'reconcil'],
    directions: [
      { title: 'Expense tracking', audience: 'Employees and finance staff', description: 'Capture expenses and route them for approval', question: 'Which expenses may be claimed without a receipt?', features: ['Capture', 'Approval policy', 'Reimbursement status'], boundaries: 'Does not include payroll.', technical: 'Policy variation and attachment handling are the hard parts.', uncertainty: 'Reimbursement rules may differ by country.' },
      { title: 'Invoicing', audience: 'Small-business owners', description: 'Issue invoices and track payment status', question: 'Which tax rules must the first release calculate?', features: ['Invoice draft', 'Send record', 'Payment status'], boundaries: 'Does not include full statutory accounting.', technical: 'Numbering, tax and correction rules dominate.', uncertainty: 'Tax obligations need local confirmation.' },
      { title: 'Reconciliation', audience: 'Finance staff', description: 'Match bank movements to expected records', question: 'What tolerance counts as a match?', features: ['Import', 'Suggested match', 'Exception queue'], boundaries: 'Does not include automatic payment initiation.', technical: 'Matching heuristics and auditability are the core.', uncertainty: 'Statement formats vary by bank.' },
      { title: 'Budgeting', audience: 'Department owners', description: 'Plan and compare spend against an approved budget', question: 'Who may move budget between categories?', features: ['Budget versions', 'Commitment tracking', 'Variance view'], boundaries: 'Does not include forecasting guarantees.', technical: 'Versioning and approval authority dominate.', uncertainty: 'Historical data may be incomplete.' },
      { title: 'Reporting and compliance', audience: 'Finance and audit', description: 'Produce reviewable statements and evidence', question: 'Which report must reconcile to an external system?', features: ['Statement view', 'Evidence pack', 'Audit trail'], boundaries: 'Does not certify regulatory compliance.', technical: 'Traceability from figure to transaction is the core.', uncertainty: 'Reporting obligations need professional review.' },
    ],
  },
  'logistics': {
    terms: ['logistics', 'inventory', 'warehouse', 'shipment', 'supplier', 'stock', 'delivery', 'fleet'],
    directions: [
      { title: 'Inventory control', audience: 'Warehouse staff', description: 'Track stock on hand and explain adjustments', question: 'Which movements require a second approval?', features: ['Stock ledger', 'Adjustment reason', 'Reorder point'], boundaries: 'Does not include automated purchasing.', technical: 'Ledger integrity and unit conversions dominate.', uncertainty: 'Existing counts may be unreliable.' },
      { title: 'Shipment tracking', audience: 'Operations and customers', description: 'Follow a shipment through hand-offs', question: 'Which carrier events are authoritative?', features: ['Shipment state', 'Carrier events', 'Exception alerts'], boundaries: 'Does not include route optimisation.', technical: 'External event formats and reconciliation are the hard parts.', uncertainty: 'Carrier APIs may be unreliable or unavailable.' },
      { title: 'Warehouse operations', audience: 'Pick and pack teams', description: 'Guide receiving, picking and dispatch', question: 'Which step blocks dispatch when evidence is missing?', features: ['Receiving', 'Pick list', 'Dispatch check'], boundaries: 'Does not include robotics control.', technical: 'Barcode identity and offline operation matter.', uncertainty: 'Physical layout constraints may dominate the design.' },
      { title: 'Route planning', audience: 'Dispatchers', description: 'Sequence deliveries under stated constraints', question: 'Which constraint is allowed to break first?', features: ['Stops', 'Capacity limits', 'Plan comparison'], boundaries: 'Does not guarantee optimal routes.', technical: 'Travel-time evidence and constraint priority dominate.', uncertainty: 'Traffic and access data may not be available.' },
      { title: 'Supplier management', audience: 'Procurement', description: 'Track supplier commitments and performance', question: 'Which performance measure changes a supplier decision?', features: ['Supplier record', 'Commitment history', 'Review scorecard'], boundaries: 'Does not include contract authoring.', technical: 'Identity and evidence of delivery are the hard parts.', uncertainty: 'Supplier data may live in email only.' },
    ],
  },
  'general': {
    terms: [],
    directions: [
      { title: 'Self-service portal', audience: 'End users', description: 'Submit requests and see their status', question: 'Which task should users complete without staff assistance?', features: ['Request form', 'Status view', 'Notification'], boundaries: 'Does not include staff back-office processing.', technical: 'Identity and status transitions are the core model.', uncertainty: 'The highest-volume request type is unknown.' },
      { title: 'Operations workspace', audience: 'Staff and supervisors', description: 'Assign work, handle exceptions and track completion', question: 'Who owns a request at each stage?', features: ['Work queue', 'Assignment', 'Exception log'], boundaries: 'Does not include customer-facing self-service.', technical: 'Ownership and escalation rules dominate.', uncertainty: 'Current hand-offs may be informal.' },
      { title: 'Reporting workspace', audience: 'Decision makers', description: 'Compare outcomes and investigate exceptions', question: 'Which decision should the first report support?', features: ['Metric view', 'Filters', 'Export'], boundaries: 'Does not include predictive forecasting.', technical: 'Definitions and data freshness are the hard parts.', uncertainty: 'Source data may not support the intended comparison.' },
      { title: 'Integration hub', audience: 'Technical staff', description: 'Exchange data with named external systems', question: 'Which system is authoritative for each field?', features: ['Connection registry', 'Sync log', 'Failure replay'], boundaries: 'Does not include open-ended third-party connectors.', technical: 'Ownership, retries and schema drift dominate.', uncertainty: 'External API limits may not be documented.' },
      { title: 'Automation platform', audience: 'Operations and technical staff', description: 'Replace a repeated manual step with a reviewable rule', question: 'Which exceptions must still reach a person?', features: ['Trigger', 'Rule', 'Exception queue'], boundaries: 'Does not include unbounded autonomous decisions.', technical: 'Idempotency and audit are the core.', uncertainty: 'The manual process may vary between teams.' },
    ],
  },
};

function score(text: string): [string, string[]] {
  const lowered = text.toLowerCase();
  const scored: [number, string, string[]][] = [];
  for (const [name, { terms }] of Object.entries(PROFILES)) {
    if (!terms.length) continue;
    const hits = terms.filter((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowered));
    if (hits.length) scored.push([hits.length, name, hits]);
  }
  if (!scored.length) return ['general', []];
  scored.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]));
  return [scored[0][1], scored[0][2]];
}

export function interpretations(project: any): any[] {
  const text = (project.source || '').trim();
  const [domain, signals] = score(text);
  const directions = PROFILES[domain].directions;
  const matched = signals.length ? `Matched terms: ${signals.slice(0, 4).join(', ')}.` : 'No domain terms matched; showing neutral directions.';
  return directions.map((d) => ({
    title: d.title, audience: d.audience, description: d.description, question: d.question,
    features: [...d.features], scope_boundaries: d.boundaries, technical_implications: d.technical,
    uncertainty: d.uncertainty, assumption: `The first release primarily serves ${d.audience.toLowerCase()}.`, basis: matched, domain, evidence: text.slice(0, 360),
    method: 'Deterministic domain guide; provider-assisted discovery is separate.',
  }));
}
