// Studio / Workbench routes (/api/v1/projects/:token/studio*).
// Mirrors Siddharth/app/routers/workbench.py.

import { AppHono, Entry, Row } from './types';
import { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import {
  HttpError, loadProject, saveProject, roleOf, requireCap,
  artifactGenerate, assessCompleteness, assessReadiness,
  refinementProposal, traceabilityMatrix, interpretations,
  contradictionDetect, duplicatesDetect, unresolvedPlaceholders,
} from './services';
import { prepareRequirementApproval, buildPendingRevisionSettlement } from './work';
import { buildOpenApiSpec, renderCsv, renderDocx, renderPdf } from './export';
import { atomicMutation, MutationPreconditionError } from './mutations';
import { authorizationGuard } from './mutation-auth';
import { auditStatement } from './audit';
import { sha256Hex, randomToken, uid, nowUnix, nowIso } from './crypto';
import { safeJson, jsonObject } from './util';

async function workAudit(db:D1Database, projectId:string, actorId:string|null, id:string, version:number) {
  const organizationId=await db.prepare('SELECT organization_id FROM projects WHERE token=?').bind(projectId).first<string>('organization_id');
  if(!organizationId) throw new HttpError(404,'Project unavailable.');
  return auditStatement(db,{organizationId,projectId,actorId},version===1?'work.created':'work.updated',
    {type:'work_item',id},{version});
}

const NOTE_KINDS = new Set([
  'Objective', 'Stakeholder', 'Meeting', 'Decision', 'Risk',
  'Feature', 'Actual outcome', 'Discovery option', 'Epic', 'Work package', 'Task',
]);

const REVISABLE_KINDS = new Set([
  'Artifact', 'Decision', 'Meeting', 'Objective', 'Risk', 'Change request',
]);

function riskBand(score: number): string {
  if (score >= 15) return 'Critical';
  if (score >= 10) return 'High';
  if (score >= 5) return 'Medium';
  return 'Low';
}

function unpackWorkItem(r: any, actorHandle?: string | null, stale?: boolean): Record<string, unknown> {
  return {
    id: r.id,
    project: r.project,
    kind: r.kind,
    version: Number(r.version),
    status: r.status,
    body: safeJson(r.body, {}),
    actor: r.actor ?? null,
    at: r.at,
    ...(actorHandle !== undefined ? { author: actorHandle } : {}),
    ...(stale !== undefined ? { stale } : {}),
  };
}

function requirementBasisMaterial(row: Row): Record<string, unknown> {
  const refs = row.refs ?? [];
  return {
    id: row.id, title: row.title, answer: row.answer, evidence: row.evidence,
    lifecycle: row.lifecycle, phase: row.phase, intent: row.intent, question: row.question,
    owner: row.owner, parent: row.parent, mergedInto: row.mergedInto ?? null,
    approved_revision: row.approved_revision ?? null, refs,
  };
}

async function requirementFingerprint(row: Row): Promise<string> {
  return sha256Hex(JSON.stringify(requirementBasisMaterial(row)));
}

async function isItemStale(db: D1Database, token: string, item: Record<string, any>, rowsById: Map<string, Row>): Promise<boolean> {
  const basis = item.body?.basis;
  if (!basis || typeof basis !== 'object' || basis.schema !== 2) return item.kind === 'Artifact';
  if (Array.isArray(basis.requirements)) {
    for (const [reqId, fp] of basis.requirements as Array<[string, string]>) {
      const row = rowsById.get(reqId);
      if (!row) return true;
      const curFp = await requirementFingerprint(row);
      if (curFp !== fp) return true;
    }
  }
  if (item.kind === 'Artifact' && !Array.isArray(basis.requirement_snapshots)) return true;
  if (Array.isArray(basis.source_versions)) {
    const srcRows = await db.prepare(`SELECT id,current_version_id FROM sources WHERE project=? AND removed=0 ORDER BY id`)
      .bind(token).all<{id:string;current_version_id:string|null}>();
    const current = new Map<string, string | null>();
    for (const source of srcRows.results ?? []) {
      const extraction = source.current_version_id ? await db.prepare(
        `SELECT id FROM source_extractions WHERE version=? AND status IN ('ok','warning') ORDER BY created DESC,id DESC LIMIT 1`
      ).bind(source.current_version_id).first<{id:string}>() : null;
      current.set(source.id, `${source.current_version_id ?? ''}|${extraction?.id ?? ''}`);
    }
    if (current.size !== basis.source_versions.length) return true;
    for (const [id, version, extraction] of basis.source_versions as Array<[string,string|null,string|null]>) {
      if (current.get(id) !== `${version ?? ''}|${extraction ?? ''}`) return true;
    }
  }
  if (Array.isArray(basis.reviewed_inputs)) {
    for (const [inputId, ver] of basis.reviewed_inputs as Array<[string, number]>) {
      const cur = await db.prepare(`SELECT version FROM work_items WHERE id=? AND project=?`).bind(inputId, token).first<{ version: number }>();
      if (!cur || Number(cur.version) !== Number(ver)) return true;
    }
  }
  return false;
}

async function computeBasis(
  db: D1Database,
  token: string,
  reqIds: string[],
  rowsById: Map<string, Row>,
  reviewedInputIds: string[] = []
): Promise<Record<string, unknown>> {
  const requirements: Array<[string, string]> = [];
  const requirement_snapshots: Array<[string, Record<string, unknown>]> = [];
  for (const id of [...new Set(reqIds)].sort()) {
    const row = rowsById.get(id);
    if (row) {
      const fp = await requirementFingerprint(row);
      requirements.push([id, fp]);
      requirement_snapshots.push([id, requirementBasisMaterial(row)]);
    }
  }
  const reviewed_inputs: Array<[string, number]> = [];
  for (const id of [...new Set(reviewedInputIds)].sort()) {
    const cur = await db.prepare(`SELECT version FROM work_items WHERE id=? AND project=?`).bind(id, token).first<{ version: number }>();
    if (cur) reviewed_inputs.push([id, Number(cur.version)]);
  }
  const srcRows = await db.prepare(
    `SELECT id, current_version_id FROM sources WHERE project=? AND removed=0 ORDER BY id`
  ).bind(token).all<{ id: string; current_version_id: string | null }>();
  const source_versions = await Promise.all((srcRows.results ?? []).map(async (s) => {
    const extraction = s.current_version_id ? await db.prepare(
      `SELECT id FROM source_extractions WHERE version=? AND status IN ('ok','warning') ORDER BY created DESC,id DESC LIMIT 1`
    ).bind(s.current_version_id).first<{id:string}>() : null;
    return [s.id, s.current_version_id, extraction?.id ?? null];
  }));
  return { schema: 2, reviewed_inputs, requirements, requirement_snapshots, source_versions, related_records: [] };
}

async function groundDocument(
  db: D1Database,
  token: string,
  data: Record<string, any>,
  reqIds: string[],
  rowsById: Map<string, Row>
): Promise<void> {
  const reqSet = new Set(reqIds);
  data.basis = await computeBasis(db, token, reqIds, rowsById);
  const work = await db.prepare(
    `SELECT id, version, status, body FROM work_items WHERE project=? AND kind IN ('Citation', 'Decision') ORDER BY id`
  ).bind(token).all<any>();

  const linked_inputs: any[] = [];
  for (const row of work.results ?? []) {
    const body = safeJson(row.body, {}) as Record<string, any>;
    if (reqSet.has(body.requirement) && (row.status === 'approved' || (Array.isArray(body.evidence) && body.evidence.length > 0))) {
      linked_inputs.push({
        id: row.id,
        version: Number(row.version),
        title: body.title || row.id,
        evidence: body.evidence ?? [],
      });
    }
  }
  data.basis = await computeBasis(db, token, reqIds, rowsById, linked_inputs.map((x) => x.id));
  data.linked_inputs = linked_inputs;
  for (const link of linked_inputs) {
    data.text = (data.text || '') + `\n\n${link.title} · v${link.version}`;
    for (const ref of link.evidence ?? []) {
      data.text += `\n${ref.quote || ''} · ${ref.version || ''}`;
    }
  }
}

async function impactOf(db: D1Database, token: string, seeds: string[]): Promise<{
  requirements: Array<{ id: string; title: string }>;
  records: Array<{ id: string; kind: string; title: string; status: string }>;
}> {
  const item = await loadProject(db, token);
  const rows = (item.rows ?? []) as Row[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const seed of seeds) {
    if (!byId.has(seed)) throw new HttpError(404, `Requirement '${seed}' not found.`);
  }
  const affected = new Set(seeds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (row.parent && affected.has(row.parent) && !affected.has(row.id)) {
        affected.add(row.id);
        changed = true;
      }
    }
  }
  const work = await db.prepare(`SELECT id, kind, status, body FROM work_items WHERE project=? ORDER BY id`).bind(token).all<any>();
  const records: Array<{ id: string; kind: string; title: string; status: string }> = [];
  for (const w of work.results ?? []) {
    const b = safeJson(w.body, {}) as Record<string, any>;
    const refs = new Set<string>([
      ...(Array.isArray(b.requirements) ? b.requirements : []),
      ...(b.schedule && typeof b.schedule === 'object' ? Object.keys(b.schedule) : []),
      ...(typeof b.requirement === 'string' && b.requirement ? [b.requirement] : []),
    ]);
    if ([...refs].some((id) => affected.has(id))) {
      records.push({ id: w.id, kind: w.kind, title: String(b.title || w.id), status: w.status });
    }
  }
  return {
    requirements: [...affected].sort().map((k) => ({ id: k, title: byId.get(k)?.title ?? k })),
    records,
  };
}

export function registerStudioRoutes(app: AppHono): void {
  // GET /api/v1/projects/:token/studio
  app.get('/api/v1/projects/:token/studio', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const offset = Math.max(0, parseInt(c.req.query('offset') ?? '0', 10) || 0);
    const limit = Math.min(150, Math.max(1, parseInt(c.req.query('limit') ?? '80', 10) || 80));

    const item = await loadProject(env.DB, token);
    const rowsById = new Map(((item.rows ?? []) as Row[]).map((r) => [r.id, r]));
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const role = (c.get('role' as never) as string) ?? '';

    const totalRes = await env.DB.prepare(`SELECT COUNT(*) AS total FROM work_items WHERE project=?`).bind(token).first<{ total: number }>();
    const work = await env.DB.prepare(
      `SELECT w.*, u.handle AS actor_handle FROM work_items w LEFT JOIN users u ON u.id = w.actor WHERE w.project=? ORDER BY w.at DESC, w.id DESC LIMIT ? OFFSET ?`
    ).bind(token, limit, offset).all<any>();

    const items: Record<string, unknown>[] = [];
    for (const r of work.results ?? []) {
      const unpacked = unpackWorkItem(r, r.actor_handle ?? r.actor ?? null);
      unpacked.stale = await isItemStale(env.DB, token, unpacked, rowsById);
      items.push(unpacked);
    }

    const memRes = await env.DB.prepare(
      `SELECT m.user_id AS id, u.handle, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.project=? ORDER BY m.role, u.handle`
    ).bind(token).all<any>();

    const actRes = await env.DB.prepare(
      `SELECT a.id, a.action, a.target, a.at, COALESCE(u.handle, a.actor, 'system') AS handle
       FROM activity a LEFT JOIN users u ON u.id = a.actor
       WHERE a.project=? ORDER BY a.id DESC LIMIT 50`
    ).bind(token).all<any>();

    const noticeRes = user
      ? await env.DB.prepare(
          `SELECT id, message, target, is_read, at FROM notices WHERE project=? AND recipient=? ORDER BY id DESC LIMIT 50`
        ).bind(token, user.id).all<any>()
      : { results: [] };

    return c.json({
      items,
      total: totalRes?.total ?? 0,
      members: memRes.results ?? [],
      activity: actRes.results ?? [],
      notices: (noticeRes.results ?? []).map((n: any) => ({ ...n, is_read: Boolean(n.is_read) })),
      role,
      self: user?.id ?? '',
    });
  });

  // GET /api/v1/projects/:token/studio/items/:key/versions
  app.get('/api/v1/projects/:token/studio/items/:key/versions', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const item = await env.DB.prepare(`SELECT id, kind FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    if (!item) throw new HttpError(404, 'Record unavailable.');
    const versions = await env.DB.prepare(
      `SELECT v.*, u.handle AS actor_handle FROM work_versions v LEFT JOIN users u ON u.id = v.actor WHERE v.item=? ORDER BY v.version DESC LIMIT 100`
    ).bind(key).all<any>();
    return c.json((versions.results ?? []).map((v) => ({
      id: key,
      kind: item.kind,
      version: Number(v.version),
      status: v.status,
      stale: false,
      body: safeJson(v.body, {}),
      actor: v.actor ?? null,
      author: v.actor_handle ?? v.actor ?? null,
      at: v.at,
    })));
  });

  // POST /api/v1/projects/:token/studio/notes
  app.post('/api/v1/projects/:token/studio/notes', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.update');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<Record<string, any>>(c.req);
    const kind = String(body.kind || '');
    if (!NOTE_KINDS.has(kind)) throw new HttpError(422, 'Choose a valid record kind.', 'kind');
    const title = String(body.title || '').trim();
    const detail = String(body.detail || '').trim();
    if (!title || title.length > 160) throw new HttpError(422, 'Enter a title up to 160 characters.', 'title');
    if (!detail || detail.length > 8000) throw new HttpError(422, 'Enter details up to 8,000 characters.', 'detail');

    const proj = await loadProject(env.DB, token);
    const rowsById = new Map(((proj.rows ?? []) as Row[]).map((r) => [r.id, r]));
    if (body.requirement && !rowsById.has(body.requirement)) {
      throw new HttpError(404, 'Requirement not found.');
    }
    if (body.target) {
      const targetRow = await env.DB.prepare(`SELECT id FROM work_items WHERE id=? AND project=?`).bind(body.target, token).first();
      if (!targetRow) throw new HttpError(404, 'Target record not found.');
    }

    const payload: Record<string, any> = { ...body, kind, title, detail };
    if (kind === 'Risk') {
      if (typeof body.likelihood !== 'number' || typeof body.impact_level !== 'number') {
        throw new HttpError(422, 'Provide likelihood and impact level (1-5).');
      }
      const score = body.likelihood * body.impact_level;
      payload.score = score;
      payload.band = riskBand(score);
      payload.scale = 'Ordinal likelihood x impact (1-5 each); not a calibrated probability.';
    } else if (kind === 'Actual outcome') {
      if (typeof body.actual_hours !== 'number' || !body.estimate) {
        throw new HttpError(422, 'Provide actual hours and an estimate.');
      }
      const estRow = await env.DB.prepare(`SELECT version, body FROM work_items WHERE id=? AND project=? AND kind='Estimate'`).bind(body.estimate, token).first<any>();
      if (!estRow) throw new HttpError(422, 'Select a valid estimate.');
      const estBody = safeJson(estRow.body, {}) as Record<string, any>;
      const planned = Number(estBody.hours || 0);
      payload.estimated_hours = planned;
      payload.variance_hours = Math.round((body.actual_hours - planned) * 100) / 100;
      payload.variance_pct = planned ? Math.round(((body.actual_hours - planned) / planned) * 1000) / 10 : null;
      payload.estimate_version = Number(estRow.version);
    }

    if (body.requirement) {
      payload.basis = await computeBasis(env.DB, token, [body.requirement], rowsById);
    }

    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const createGuard=authorizationGuard(token,c.get('mutationActor' as never) as any,'project.update');
    await atomicMutation(env.DB,createGuard.sql,createGuard.values,[
      await workAudit(env.DB,token,actorId,key,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, kind, 1, 'draft', JSON.stringify(payload), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(payload), 'draft', actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Created ${kind}: ${title}`, key, now),
    ],[{sql:'SELECT 1 FROM projects WHERE token=? AND revision=?',values:[token,proj.revision]}]);
    return c.json({ id: key, project: token, kind, version: 1, status: 'draft', body: payload, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // POST /api/v1/projects/:token/studio/comments
  app.post('/api/v1/projects/:token/studio/comments', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'comment.create');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{ title?: string; detail?: string; target?: string; parent?: string }>(c.req);
    const title = String(body.title || '').trim();
    const detail = String(body.detail || '').trim();
    const target = String(body.target || '').trim();
    const parent = String(body.parent || '').trim();
    if (!title || !detail || !target) throw new HttpError(422, 'Provide title, detail, and target.');

    if (parent) {
      const pRow = await env.DB.prepare(`SELECT kind, status FROM work_items WHERE id=? AND project=?`).bind(parent, token).first<any>();
      if (!pRow) throw new HttpError(404, 'Parent comment not found.');
      if (pRow.kind !== 'Comment') throw new HttpError(422, 'Parent must be a comment.');
      if (pRow.status === 'resolved') throw new HttpError(409, 'Cannot reply to a resolved thread.');
    }

    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const payload = { title, detail, target, parent, author: user?.handle ?? 'local' };
    const createGuard=authorizationGuard(token,c.get('mutationActor' as never) as any,'comment.create');
    await atomicMutation(env.DB,createGuard.sql,createGuard.values,[
      await workAudit(env.DB,token,actorId,key,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Comment', 1, 'posted', JSON.stringify(payload), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(payload), 'posted', actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Commented: ${title}`, key, now),
    ],parent?[{sql:"SELECT 1 FROM work_items WHERE id=? AND project=? AND kind='Comment' AND status<>'resolved'",values:[parent,token]}]:[]);
    return c.json({ id: key, project: token, kind: 'Comment', version: 1, status: 'posted', body: payload, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // POST /api/v1/projects/:token/studio/change-requests
  app.post('/api/v1/projects/:token/studio/change-requests', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'requirement.submit');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{
      title?: string; detail?: string; target?: string; requirements?: string[];
      schedule_impact?: string; cost_impact?: string; risks?: string; approvals?: string;
    }>(c.req);
    const title = String(body.title || '').trim();
    const detail = String(body.detail || '').trim();
    if (!title || !detail) throw new HttpError(422, 'Provide change request title and detail.');
    const reqs = Array.isArray(body.requirements) ? body.requirements : [];
    const impact = reqs.length ? await impactOf(env.DB, token, reqs) : { requirements: [], records: [] };

    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const payload = {
      title, detail,
      target: body.target ?? '',
      requirements: reqs,
      schedule_impact: body.schedule_impact ?? '',
      cost_impact: body.cost_impact ?? '',
      risks: body.risks ?? '',
      approvals: body.approvals ?? '',
      impact,
    };
    const createGuard=authorizationGuard(token,c.get('mutationActor' as never) as any,'requirement.submit');
    await atomicMutation(env.DB,createGuard.sql,createGuard.values,[
      await workAudit(env.DB,token,actorId,key,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Change request', 1, 'submitted', JSON.stringify(payload), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(payload), 'submitted', actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Submitted change request: ${title}`, key, now),
    ]);
    return c.json({ id: key, project: token, kind: 'Change request', version: 1, status: 'submitted', body: payload, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // POST /api/v1/projects/:token/studio/estimates
  app.post('/api/v1/projects/:token/studio/estimates', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.update');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{
      title: string; requirement: string; low: number; likely: number; high: number;
      rate: number; currency: string; assumption: string; priority?: string;
      assignee?: string; reach?: number; impact?: number; confidence?: number;
    }>(c.req);
    if (!/^[A-Z]{3}$/.test(body.currency || '')) throw new HttpError(422, 'Use a 3-letter currency code (e.g. USD).', 'currency');
    if (body.low > body.likely || body.likely > body.high || body.low < 0) {
      throw new HttpError(422, 'Ensure 0 <= low <= likely <= high.');
    }

    const proj = await loadProject(env.DB, token);
    const rowsById = new Map(((proj.rows ?? []) as Row[]).map((r) => [r.id, r]));
    if (!rowsById.has(body.requirement)) throw new HttpError(404, 'Requirement not found.');

    const hours = Math.round(((body.low + 4 * body.likely + body.high) / 6) * 100) / 100;
    const labor_cost = Math.round(hours * body.rate * 100) / 100;
    const reach = body.reach ?? 1;
    const impactVal = body.impact ?? 1;
    const confidence = body.confidence ?? 0.5;
    const rice = Math.round(((reach * impactVal * confidence) / Math.max(1, hours)) * 100) / 100;
    const basis = await computeBasis(env.DB, token, [body.requirement], rowsById);

    const payload = {
      title: body.title,
      requirement: body.requirement,
      low: body.low,
      likely: body.likely,
      high: body.high,
      rate: body.rate,
      currency: body.currency,
      priority: body.priority ?? 'Should',
      assumption: body.assumption,
      assignee: body.assignee ?? '',
      reach,
      impact: impactVal,
      confidence,
      hours,
      labor_cost,
      rice,
      basis,
    };

    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const createGuard=authorizationGuard(token,c.get('mutationActor' as never) as any,'project.update');
    await atomicMutation(env.DB,createGuard.sql,createGuard.values,[
      await workAudit(env.DB,token,actorId,key,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Estimate', 1, 'draft', JSON.stringify(payload), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(payload), 'draft', actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Created Estimate: ${body.title}`, key, now),
    ],[{sql:'SELECT 1 FROM projects WHERE token=? AND revision=?',values:[token,proj.revision]}]);
    return c.json({ id: key, project: token, kind: 'Estimate', version: 1, status: 'draft', body: payload, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // POST /api/v1/projects/:token/studio/scenarios
  app.post('/api/v1/projects/:token/studio/scenarios', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.update');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<any>(c.req);
    if (!Array.isArray(body.estimates) || !body.estimates.length) {
      throw new HttpError(422, 'Select at least one estimate.');
    }

    const item = await loadProject(env.DB, token);
    const rowsById = new Map(((item.rows ?? []) as Row[]).map((r) => [r.id, r]));
    const rowsRecord: Record<string, Row> = {};
    for (const r of (item.rows ?? []) as Row[]) rowsRecord[r.id] = r;

    const selectedEstimates: Record<string, any>[] = [];
    const reqIds: string[] = [];
    for (const estId of body.estimates as string[]) {
      const estRow = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=? AND kind='Estimate'`).bind(estId, token).first<any>();
      if (!estRow) throw new HttpError(404, `Estimate '${estId}' not found.`);
      const unpacked = unpackWorkItem(estRow);
      if (await isItemStale(env.DB, token, unpacked, rowsById)) {
        throw new HttpError(422, `Estimate '${(unpacked.body as any).title || estId}' is stale; revise it first.`);
      }
      const estBody = unpacked.body as Record<string, any>;
      selectedEstimates.push(estBody);
      if (estBody.requirement) reqIds.push(estBody.requirement);
    }

    // Map model.estimates to requirement IDs for scenarioCalc
    const calcInput = { ...body, estimates: reqIds };
    const { scenarioCalc } = await import('./services');
    let result: Record<string, any>;
    try {
      result = scenarioCalc(calcInput, selectedEstimates, rowsRecord);
    } catch (err: any) {
      throw new HttpError(422, err?.message || 'Unable to compute scenario.');
    }
    result.estimates = body.estimates;
    result.basis = await computeBasis(env.DB, token, reqIds, rowsById, body.estimates);

    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const createGuard=authorizationGuard(token,c.get('mutationActor' as never) as any,'project.update');
    await atomicMutation(env.DB,createGuard.sql,createGuard.values,[
      await workAudit(env.DB,token,actorId,key,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Scenario', 1, 'draft', JSON.stringify(result), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(result), 'draft', actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Created Scenario: ${body.title}`, key, now),
    ],[{sql:'SELECT 1 FROM projects WHERE token=? AND revision=?',values:[token,item.revision]}]);
    return c.json({ id: key, project: token, kind: 'Scenario', version: 1, status: 'draft', body: result, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // POST /api/v1/projects/:token/studio/scenarios/compare
  app.post('/api/v1/projects/:token/studio/scenarios/compare', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.read');
    const env = c.env;
    const token = c.req.param('token');
    const body = await jsonObject<{ left: string; right: string }>(c.req);
    const leftResult = await env.DB.prepare(`SELECT body FROM work_items WHERE id=? AND project=? AND kind='Scenario'`).bind(body.left, token).first<{ body: string }>();
    const rightResult = await env.DB.prepare(`SELECT body FROM work_items WHERE id=? AND project=? AND kind='Scenario'`).bind(body.right, token).first<{ body: string }>();
    if (!leftResult || !rightResult) throw new HttpError(404, 'One or both scenarios not found.');
    const left = safeJson(leftResult.body, {}) as any;
    const right = safeJson(rightResult.body, {}) as any;
    if (left.currency !== right.currency) throw new HttpError(422, 'Compare scenarios in one currency.');

    const leftKeys = new Set(Object.keys(left.schedule ?? {}));
    const rightKeys = new Set(Object.keys(right.schedule ?? {}));
    const added = [...rightKeys].filter((k) => !leftKeys.has(k)).sort();
    const removed = [...leftKeys].filter((k) => !rightKeys.has(k)).sort();
    const common = [...leftKeys].filter((k) => rightKeys.has(k)).sort();

    return c.json({
      left: { id: body.left, title: left.title, duration_days: left.duration_days, effort_hours: left.effort_hours, total: left.total, finish: left.finish },
      right: { id: body.right, title: right.title, duration_days: right.duration_days, effort_hours: right.effort_hours, total: right.total, finish: right.finish },
      delta: {
        duration_days: Number(right.duration_days ?? 0) - Number(left.duration_days ?? 0),
        effort_hours: Math.round((Number(right.effort_hours ?? 0) - Number(left.effort_hours ?? 0)) * 100) / 100,
        total: Math.round((Number(right.total ?? 0) - Number(left.total ?? 0)) * 100) / 100,
      },
      added,
      removed,
      common,
      currency: left.currency,
      warnings: [...(left.warnings ?? []), ...(right.warnings ?? [])],
      note: 'Delta compares right minus left across shared and distinct scheduled requirements.',
    });
  });

  // POST /api/v1/projects/:token/studio/artifacts
  app.post('/api/v1/projects/:token/studio/artifacts', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'artifact.create');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{ kind: string; title: string; requirements?: string[]; ids?: string[]; notes?: string }>(c.req);
    const reqIds = body.requirements ?? body.ids ?? [];
    const item = await loadProject(env.DB, token);
    const rowsById = new Map(((item.rows ?? []) as Row[]).map((r) => [r.id, r]));

    let generated: Record<string, any>;
    try {
      generated = artifactGenerate(body.kind, body.title, item, reqIds, body.notes ?? '');
    } catch (err: any) {
      throw new HttpError(422, err?.message || 'Unable to generate artifact.');
    }
    if (body.kind === 'API design') {
      const selectedRows = ((item.rows ?? []) as Row[]).filter((r) => reqIds.includes(r.id));
      generated.openapi = buildOpenApiSpec(body.title, selectedRows);
    }
    await groundDocument(env.DB, token, generated, reqIds, rowsById);

    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const createGuard=authorizationGuard(token,c.get('mutationActor' as never) as any,'artifact.create');
    await atomicMutation(env.DB,createGuard.sql,createGuard.values,[
      auditStatement(env.DB,{organizationId:item.organization_id!,projectId:token,actorId},'artifact.created',{type:'artifact',id:key},{kind:body.kind,version:1}),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Artifact', 1, 'draft', JSON.stringify(generated), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(generated), 'draft', actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Generated ${body.kind}: ${body.title}`, key, now),
    ],[{sql:'SELECT 1 FROM projects WHERE token=? AND revision=?',values:[token,item.revision]}]);
    return c.json({ id: key, project: token, kind: 'Artifact', version: 1, status: 'draft', body: generated, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // PUT /api/v1/projects/:token/studio/items/:key
  app.put('/api/v1/projects/:token/studio/items/:key', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{ version: number; text?: string; body?: Record<string, unknown> }>(c.req);

    const existing = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    if (!existing) throw new HttpError(404, 'Record unavailable.');
    if (!REVISABLE_KINDS.has(existing.kind)) throw new HttpError(422, `${existing.kind} records cannot be revised directly.`);
    requireCap((c.get('role' as never) as string) ?? '', existing.kind === 'Artifact' ? 'artifact.edit' : 'project.update');

    const expectedVersion = Number(body.version);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || expectedVersion !== Number(existing.version)) {
      throw new HttpError(409, 'Record changed. Reload before saving.');
    }
    const editableStates = existing.kind === 'Artifact'
      ? ['draft', 'changes_requested', 'approved']
      : ['draft', 'changes_requested'];
    if (!editableStates.includes(existing.status)) {
      throw new HttpError(409, 'Submit a new revision after review has started.');
    }
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 64000) {
      throw new HttpError(422, 'Provide text between 1 and 64,000 characters.');
    }
    const nextBody = safeJson(existing.body, {}) as Record<string, any>;
    if (existing.kind === 'Artifact') nextBody.text = body.text;
    else nextBody.detail = body.text;

    // Editing an approved artifact creates a draft version. Its previous
    // approved content remains in work_versions for audit and rollback.
    const nextStatus = existing.status === 'approved' ? 'draft' : existing.status;
    const now = nowIso();
    const actorId = user?.id ?? null;
    const mutationAuth = authorizationGuard(token, c.get('mutationActor' as never) as any, existing.kind === 'Artifact' ? 'artifact.edit' : 'project.update');
    try {
      await atomicMutation(env.DB,
        `SELECT 1 FROM work_items WHERE id=? AND project=? AND version=? AND status=? AND EXISTS (${mutationAuth.sql})`,
        [key, token, expectedVersion, existing.status, ...mutationAuth.values],
        [
          ...(existing.kind==='Artifact'?[auditStatement(env.DB,{organizationId:await env.DB.prepare('SELECT organization_id FROM projects WHERE token=?').bind(token).first<string>('organization_id')??'',projectId:token,actorId},'artifact.updated',{type:'artifact',id:key},{version:expectedVersion+1})]:[await workAudit(env.DB,token,actorId,key,expectedVersion+1)]),
          env.DB.prepare(`UPDATE work_items SET body=?, status=?, actor=?, at=?, version=version+1 WHERE id=? AND project=? AND version=? AND status=?`)
            .bind(JSON.stringify(nextBody), nextStatus, actorId, now, key, token, expectedVersion, existing.status),
          env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, expectedVersion + 1, JSON.stringify(nextBody), nextStatus, actorId, now),
          env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Revised ${existing.kind}`, key, now),
        ]
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'MutationPreconditionError') throw new HttpError(409, 'Record changed. Reload before saving.');
      throw error;
    }
    const updated = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    return c.json(unpackWorkItem(updated, user?.handle ?? null, false));
  });

  // POST /api/v1/projects/:token/studio/items/:key/review
  app.post('/api/v1/projects/:token/studio/items/:key/review', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const role = (c.get('role' as never) as string) ?? '';
    const body = await jsonObject<{ version: number; state: string; rationale?: string; replaces?: string }>(c.req);

    const existing = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    if (!existing) throw new HttpError(404, 'Record unavailable.');

    const oldStatus = String(existing.status);
    const nextState = String(body.state || '');
    const capability = existing.kind === 'Comment'
      ? 'comment.resolve'
      : existing.kind === 'Comparison'
      ? 'finding.review'
      : existing.kind === 'Requirement revision'
      ? nextState === 'approved' ? 'requirement.approve' : nextState === 'rejected' ? 'requirement.reject' : 'requirement.submit'
      : existing.kind === 'Artifact'
      ? ['approved', 'rejected', 'superseded'].includes(nextState) ? 'artifact.approve' : 'artifact.edit'
      : ['approved', 'rejected', 'superseded'].includes(nextState) ? 'register.review' : 'project.update';
    requireCap(role, capability);
    const rationale = String(body.rationale || '').trim();
    if (!rationale || rationale.length > 2000) throw new HttpError(422, 'Provide a review rationale.');

    let allowed: string[] = [];
    if (existing.kind === 'Comment') {
      allowed = oldStatus === 'posted' ? ['resolved'] : [];
    } else if (existing.kind === 'Comparison') {
      allowed = ['under_review', 'dismissed', 'resolved', 'escalated'];
    } else if (oldStatus === 'draft' || oldStatus === 'changes_requested') {
      allowed = ['submitted'];
    } else if (oldStatus === 'submitted' || oldStatus === 'under_review') {
      allowed = ['approved', 'rejected', 'changes_requested', 'under_review'];
    } else if (oldStatus === 'approved') {
      allowed = ['superseded'];
    }
    if (!allowed.includes(nextState)) {
      throw new HttpError(409, 'Review transition unavailable.');
    }

    if (['approved', 'rejected', 'superseded'].includes(nextState) && role !== 'Owner' && role !== 'Reviewer') {
      throw new HttpError(403, 'Approval requires a reviewer or owner.');
    }

    const oldBody = safeJson(existing.body, {}) as Record<string, any>;
    const now = nowIso();
    const actorId = user?.id ?? null;
    const expectedVersion = Number(body.version);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || expectedVersion !== Number(existing.version)) {
      throw new HttpError(409, 'Record changed. Reload before reviewing.');
    }

    // A requirement and its pending revision are settled together. The
    // baseline answer stays intact while pending and rejection only clears the
    // pointer; approval applies the proposed answer and marks the exact version.
    if (existing.kind === 'Requirement revision' && (nextState === 'approved' || nextState === 'rejected')) {
      const proj = await loadProject(env.DB, token);
      const row = ((proj.rows ?? []) as Row[]).find((r) => r.id === oldBody.requirement);
      if (!row || row.refinement_revision !== key) {
        throw new HttpError(409, 'This revision is no longer the pending revision for its requirement.');
      }
      const proposed = String(oldBody.proposed || oldBody.text || '').trim();
      let settlement;
      if (nextState === 'approved') {
        settlement = await prepareRequirementApproval(env.DB, token, row, {
          answer: proposed,
          owner: row.owner || '',
          origin: 'Requirement revision',
          role,
          actorId,
          refinement: key,
          rationale,
        });
        if (!settlement) throw new HttpError(409, 'Pending revision settlement is unavailable.');
      } else {
        settlement = await buildPendingRevisionSettlement(
          env.DB, token, String(oldBody.requirement), key, actorId, rationale, 'rejected', proposed
        );
        delete row.refinement_revision;
      }
      if (Number(settlement.preconditionValues[2]) !== expectedVersion) {
        throw new HttpError(409, 'This revision changed. Reload before reviewing.');
      }
      const extraStatements: D1PreparedStatement[] = [
        ...settlement.statements,
        env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`)
          .bind(token, actorId, `Requirement revision ${nextState}`, key, now),
      ];
      if (existing.actor && existing.actor !== actorId) {
        extraStatements.push(env.DB.prepare(
          `INSERT INTO notices(project,recipient,message,target,is_read,at) VALUES(?,?,?,?,0,?)`
        ).bind(token, existing.actor, `Requirement revision "${oldBody.title || key}" marked ${nextState}.`, key, now));
      }
      await saveProject(env.DB, proj, `Requirement revision ${nextState}`, row.answer || '', proposed, undefined, {
        actor: c.get('mutationActor').userId,
        preconditions: [
          authorizationGuard(token, c.get('mutationActor' as never) as any, nextState === 'approved' ? 'requirement.approve' : 'requirement.reject'),
          { sql: settlement.preconditionSql, values: settlement.preconditionValues },
        ],
        statements: extraStatements,
      });
      const updatedRevision = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
      return c.json(unpackWorkItem(updatedRevision, user?.handle ?? null, false));
    }

    if (nextState === 'approved') {
      const proj = await loadProject(env.DB, token);
      const rowsById = new Map(((proj.rows ?? []) as Row[]).map((r) => [r.id, r]));
      if (await isItemStale(env.DB, token, { kind: existing.kind, body: oldBody }, rowsById)) {
        throw new HttpError(409, 'Inputs changed. Revise the record before approval.');
      }
    }

    const statements: D1PreparedStatement[] = [];
    const reviewGuard = authorizationGuard(token, c.get('mutationActor' as never) as any, capability);
    const extraPreconditions: Array<{ sql: string; values: Array<string | number | null> }> = [reviewGuard];
    if (nextState === 'approved' && existing.kind === 'Artifact') {
      const basis = oldBody.basis;
      const requirementSnapshots = JSON.stringify(Array.isArray(basis?.requirement_snapshots) ? basis.requirement_snapshots : []);
      extraPreconditions.push({
        sql: `SELECT 1 WHERE NOT EXISTS (
          SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
            SELECT 1 FROM entities e WHERE e.project=? AND e.kind='rows'
              AND e.id=json_extract(j.value,'$[0]')
              AND json_extract(e.body,'$.title') IS json_extract(j.value,'$[1].title')
              AND json_extract(e.body,'$.answer') IS json_extract(j.value,'$[1].answer')
              AND json_extract(e.body,'$.evidence') IS json_extract(j.value,'$[1].evidence')
              AND json_extract(e.body,'$.lifecycle') IS json_extract(j.value,'$[1].lifecycle')
              AND json_extract(e.body,'$.phase') IS json_extract(j.value,'$[1].phase')
              AND json_extract(e.body,'$.intent') IS json_extract(j.value,'$[1].intent')
              AND json_extract(e.body,'$.question') IS json_extract(j.value,'$[1].question')
              AND json_extract(e.body,'$.owner') IS json_extract(j.value,'$[1].owner')
              AND json_extract(e.body,'$.parent') IS json_extract(j.value,'$[1].parent')
              AND json_extract(e.body,'$.mergedInto') IS json_extract(j.value,'$[1].mergedInto')
              AND json_extract(e.body,'$.approved_revision') IS json_extract(j.value,'$[1].approved_revision')
              AND json(COALESCE(json_extract(e.body,'$.refs'),'[]'))=json(COALESCE(json_extract(j.value,'$[1].refs'),'[]'))
          )
        )`,
        values: [requirementSnapshots, token],
      });
      const sourceBasis = JSON.stringify(Array.isArray(basis?.source_versions) ? basis.source_versions : []);
      extraPreconditions.push({
        sql: `SELECT 1 WHERE (SELECT COUNT(*) FROM sources WHERE project=? AND removed=0)=json_array_length(?)
          AND NOT EXISTS (
            SELECT 1 FROM json_each(?) j
            WHERE NOT EXISTS (
              SELECT 1 FROM sources s WHERE s.project=? AND s.removed=0
                AND s.id=json_extract(j.value,'$[0]')
                AND COALESCE(s.current_version_id,'')=COALESCE(json_extract(j.value,'$[1]'),'')
                AND COALESCE((SELECT e.id FROM source_extractions e WHERE e.version=s.current_version_id
                  AND e.status IN ('ok','warning') ORDER BY e.created DESC,e.id DESC LIMIT 1),'')
                  =COALESCE(json_extract(j.value,'$[2]'),'')
            )
          )`,
        values: [token, sourceBasis, sourceBasis, token],
      });
      const reviewed = JSON.stringify(Array.isArray(basis?.reviewed_inputs) ? basis.reviewed_inputs : []);
      extraPreconditions.push({
        sql: `SELECT 1 WHERE NOT EXISTS (
          SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
            SELECT 1 FROM work_items w WHERE w.id=json_extract(j.value,'$[0]') AND w.project=?
              AND w.version=json_extract(j.value,'$[1]')
          )
        )`,
        values: [reviewed, token],
      });
    }
    // Handle replaces in the same transaction as the replacement approval.
    const replaces = String(body.replaces || '').trim();
    if (replaces) {
      if (replaces === key) throw new HttpError(422, 'A record cannot replace itself.');
      const repRow = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(replaces, token).first<any>();
      if (!repRow) throw new HttpError(404, 'Replaced record not found.');
      if (repRow.kind !== existing.kind) throw new HttpError(422, 'Replacement must have the same kind.');
      if (repRow.status !== 'approved' || nextState !== 'approved') {
        throw new HttpError(409, 'Only an approved record can be superseded by an approved replacement.');
      }
      {
        const repBody = safeJson(repRow.body, {}) as Record<string, any>;
        repBody.superseded_by = key;
        const repNextVer = Number(repRow.version) + 1;
        extraPreconditions.push({
          sql: `SELECT 1 FROM work_items WHERE id=? AND project=? AND kind=? AND version=? AND status='approved'`,
          values: [replaces, token, existing.kind, Number(repRow.version)],
        });
        statements.push(
          env.DB.prepare(`UPDATE work_items SET status='superseded', version=?, body=?, actor=?, at=? WHERE id=? AND project=? AND version=? AND status='approved'`)
            .bind(repNextVer, JSON.stringify(repBody), actorId, now, replaces, token, Number(repRow.version)),
          env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`)
            .bind(replaces, repNextVer, JSON.stringify(repBody), 'superseded', actorId, now),
        );
      }
    }

    const updatedBody = { ...oldBody, review_rationale: rationale, reviewed_by: user?.handle ?? 'local', reviewed_at: now };
    statements.push(
      env.DB.prepare(`UPDATE work_items SET status=?, body=?, actor=?, at=?, version=version+1 WHERE id=? AND project=? AND version=? AND status=?`)
        .bind(nextState, JSON.stringify(updatedBody), actorId, now, key, token, expectedVersion, oldStatus),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, expectedVersion + 1, JSON.stringify(updatedBody), nextState, actorId, now),
      env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `${existing.kind} ${nextState}`, key, now),
    );
    if (existing.actor && existing.actor !== actorId) {
      statements.push(env.DB.prepare(
        `INSERT INTO notices(project,recipient,message,target,is_read,at) VALUES(?,?,?,?,0,?)`
      ).bind(token, existing.actor, `${existing.kind} "${oldBody.title || key}" marked ${nextState}.`, key, now));
    }
    if(existing.kind==='Artifact')statements.push(auditStatement(env.DB,{organizationId:await env.DB.prepare('SELECT organization_id FROM projects WHERE token=?').bind(token).first<string>('organization_id')??'',projectId:token,actorId},nextState==='approved'?'artifact.approved':'artifact.updated',{type:'artifact',id:key},{version:expectedVersion+1}));
    else statements.push(await workAudit(env.DB,token,actorId,key,expectedVersion+1));
    const predicate = `SELECT 1 FROM work_items WHERE id=? AND project=? AND version=? AND status=?`;
    const values: Array<string | number | null> = [key, token, expectedVersion, oldStatus];
    try {
      await atomicMutation(env.DB, predicate, values, statements, extraPreconditions);
    } catch (error) {
      if (error instanceof Error && error.name === 'MutationPreconditionError') {
        throw new HttpError(409, 'Record changed. Reload before reviewing.');
      }
      throw error;
    }

    const updated = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    return c.json(unpackWorkItem(updated, user?.handle ?? null, false));
  });

  // POST /api/v1/projects/:token/studio/items/:key/regenerate
  app.post('/api/v1/projects/:token/studio/items/:key/regenerate', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'artifact.edit');
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{ version: number; rationale: string }>(c.req);
    if (!body.rationale?.trim()) throw new HttpError(422, 'Provide a regeneration rationale.');

    const existing = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=? AND kind='Artifact'`).bind(key, token).first<any>();
    if (!existing) throw new HttpError(404, 'Artifact not found.');
    const expectedVersion = Number(body.version);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || expectedVersion !== Number(existing.version)) {
      throw new HttpError(409, 'Artifact changed. Reload before regenerating.');
    }
    if (!['draft', 'changes_requested', 'approved'].includes(existing.status)) {
      throw new HttpError(409, 'Submit a new artifact revision after review has started.');
    }
    const artifact = safeJson(existing.body, {}) as Record<string, any>;
    const proj = await loadProject(env.DB, token);
    const rowsById = new Map(((proj.rows ?? []) as Row[]).map((r) => [r.id, r]));

    const reqIds = Array.isArray(artifact.requirements) ? artifact.requirements : [];
    const kind = artifact.kind || artifact.type || 'Requirements specification';
    const regenerated = artifactGenerate(kind, artifact.title || 'Artifact', proj, reqIds, artifact.notes ?? '');
    if (kind === 'API design') {
      const selectedRows = ((proj.rows ?? []) as Row[]).filter((r) => reqIds.includes(r.id));
      regenerated.openapi = buildOpenApiSpec(artifact.title || 'API Design', selectedRows);
    }
    regenerated.regeneration_rationale = body.rationale.trim();
    await groundDocument(env.DB, token, regenerated, reqIds, rowsById);

    const now = nowIso();
    const actorId = user?.id ?? null;
    const mutationAuth = authorizationGuard(token, c.get('mutationActor' as never) as any, 'artifact.edit');
    const nextStatus = existing.status === 'approved' ? 'draft' : existing.status;
    try {
      await atomicMutation(env.DB,
        `SELECT 1 FROM work_items WHERE id=? AND project=? AND version=? AND status=? AND EXISTS (${mutationAuth.sql})`,
        [key, token, expectedVersion, existing.status, ...mutationAuth.values],
        [
          ...(existing.kind==='Artifact'?[auditStatement(env.DB,{organizationId:await env.DB.prepare('SELECT organization_id FROM projects WHERE token=?').bind(token).first<string>('organization_id')??'',projectId:token,actorId},'artifact.updated',{type:'artifact',id:key},{version:expectedVersion+1})]:[await workAudit(env.DB,token,actorId,key,expectedVersion+1)]),
          env.DB.prepare(`UPDATE work_items SET body=?, status=?, actor=?, at=?, version=version+1 WHERE id=? AND project=? AND version=? AND status=?`)
            .bind(JSON.stringify(regenerated), nextStatus, actorId, now, key, token, expectedVersion, existing.status),
          env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, expectedVersion + 1, JSON.stringify(regenerated), nextStatus, actorId, now),
          env.DB.prepare(`INSERT INTO activity(project,actor,action,target,at) VALUES(?,?,?,?,?)`).bind(token, actorId, `Regenerated ${kind}`, key, now),
        ]
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'MutationPreconditionError') throw new HttpError(409, 'Artifact changed. Reload before regenerating.');
      throw error;
    }
    const updated = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    return c.json(unpackWorkItem(updated, user?.handle ?? null, false));
  });

  // POST /api/v1/projects/:token/studio/compare
  app.post('/api/v1/projects/:token/studio/compare', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.update');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;

    const basis=await env.DB.prepare('SELECT organization_id,evidence_generation,revision FROM projects WHERE token=?')
      .bind(token).first<{organization_id:string;evidence_generation:number;revision:number}>();
    if(!basis)throw new HttpError(404,'Project unavailable.');
    const segs = await env.DB.prepare(
      `SELECT s.id AS source, v.id AS version, g.id AS segment, g.text, g.start, g.locator
       FROM sources s
       JOIN source_versions v ON v.id = s.current_version_id
       JOIN source_extractions x ON x.id = (
         SELECT id FROM source_extractions WHERE version=v.id AND status IN ('ok','warning') ORDER BY created DESC, rowid DESC LIMIT 1
       )
       JOIN source_segments g ON g.extraction = x.id
       WHERE s.project=? AND s.removed=0
       ORDER BY s.id, g.ordinal LIMIT 200`
    ).bind(token).all<any>();

    const refs = (segs.results ?? []).map((r) => ({
      source: r.source as string,
      version: r.version as string,
      segment: r.segment as string,
      quote: (r.text as string).slice(0, 500),
      start: Number(r.start),
      end: Number(r.start) + Math.min(500, (r.text as string).length),
      locator: safeJson(r.locator, {}),
    }));

    const precRow = await env.DB.prepare(
      `SELECT body FROM work_items WHERE project=? AND kind='Source precedence' ORDER BY at LIMIT 1`
    ).bind(token).first<{ body: string }>();
    const order: string[] = precRow ? ((safeJson(precRow.body, {}) as any).order ?? []) : [];
    const rank = new Map(order.map((s, i) => [s, i]));

    const existingRes = await env.DB.prepare(
      `SELECT json_extract(body, '$.fingerprint') AS fp FROM work_items WHERE project=? AND kind='Comparison'`
    ).bind(token).all<{ fp: string }>();
    const seenFp = new Set((existingRes.results ?? []).map((r) => r.fp).filter(Boolean));

    const STOP = new Set('a an the is are be must shall should can will of to with by for and in on our users user customers system support have'.split(' '));
    const termsOf = (t: string) => new Set(((t.toLowerCase().match(/[a-z0-9]+/g)) ?? []).filter((w) => !STOP.has(w)));

    let checked = 0;
    let created = 0;
    let capped = false;
    const now = nowIso();
    const actorId = user?.id ?? null;
    const stmts: any[] = [];

    for (let i = 0; i < refs.length; i++) {
      for (let j = i + 1; j < refs.length; j++) {
        if (refs[i].source === refs[j].source) continue;
        checked++;
        if (checked > 1500) { capped = true; break; }
        const left = refs[i];
        const right = refs[j];
        const opposing = contradictionDetect([{ id: 'l', text: left.quote }, { id: 'r', text: right.quote }]).length > 0;
        const identical = left.quote.toLowerCase() === right.quote.toLowerCase();
        const t1 = termsOf(left.quote);
        const t2 = termsOf(right.quote);
        const common = [...t1].filter((w) => t2.has(w));
        const unionSize = new Set([...t1, ...t2]).size;
        const jaccard = common.length / Math.max(1, unionSize);

        if (!opposing && !identical && !(common.length >= 2 && jaccard >= 0.35)) continue;
        const relation = opposing ? 'contradictory' : identical || jaccard >= 0.75 ? 'equivalent' : 'overlapping';
        const fp = await sha256Hex(`${left.source}|${left.quote}|${right.source}|${right.quote}|${relation}`);
        if (seenFp.has(fp)) continue;
        seenFp.add(fp);

        let precedence: Record<string, unknown> | null = null;
        const rl = rank.get(left.source);
        const rr = rank.get(right.source);
        if (rl !== undefined && rr !== undefined && rl !== rr) {
          const [higher, lower] = rl < rr ? [left.source, right.source] : [right.source, left.source];
          precedence = {
            higher,
            lower,
            advisory: true,
            basis: 'Project source precedence. A reviewer decides whether it applies to this statement.',
          };
        }

        const payload = {
          fingerprint: fp,
          title: `Cross-source ${relation}: ${left.quote.slice(0, 60)}`,
          reason: relation === 'contradictory'
            ? 'These statements from different sources appear to conflict.'
            : 'Compare the two extractions in context before deciding whether they describe the same obligation.',
          relation,
          precedence,
          evidence: [left, right],
        };
        const wid = uid();
        stmts.push(
          env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(wid, token, 'Comparison', 1, 'open', JSON.stringify(payload), actorId, now),
          env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(wid, 1, JSON.stringify(payload), 'open', actorId, now)
        );
        created++;
        if (created >= 30) { capped = true; break; }
      }
      if (capped) break;
    }

    if (stmts.length > 0) {
      const guard=authorizationGuard(token,c.get('mutationActor' as never) as any,'project.update');
      stmts.push(auditStatement(env.DB,{organizationId:basis.organization_id,projectId:token,actorId},
        'work.compared',{type:'project',id:token},{count:created}));
      await atomicMutation(env.DB,guard.sql,guard.values,stmts,[{
        sql:'SELECT 1 FROM projects WHERE token=? AND evidence_generation=? AND revision=?',
        values:[token,basis.evidence_generation,basis.revision],
      }]);
    }
    return c.json({ created, capped, checked });
  });

  // GET /api/v1/projects/:token/studio/drift/:source
  app.get('/api/v1/projects/:token/studio/drift/:source', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const source = c.req.param('source');
    const owned = await env.DB.prepare(
      `SELECT 1 FROM sources WHERE id=? AND project=?`
    ).bind(source, token).first();
    if (!owned) throw new HttpError(404, 'Source not found.');
    const versions = await env.DB.prepare(
      `SELECT v.id, v.version, (SELECT text FROM source_extractions WHERE version=v.id AND status IN ('ok','warning') ORDER BY created DESC, rowid DESC LIMIT 1) AS text
       FROM source_versions v WHERE v.source=? AND v.project=? ORDER BY v.version DESC LIMIT 2`
    ).bind(source, token).all<any>();
    if ((versions.results?.length ?? 0) < 2) return c.json({});
    const old = versions.results![1];
    const newer = versions.results![0];
    const oldLines = (old.text || '').split('\n');
    const newLines = (newer.text || '').split('\n');
    const changes: string[] = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen; i++) {
      if (oldLines[i] !== newLines[i]) {
        changes.push(`-${oldLines[i] ?? ''}`);
        changes.push(`+${newLines[i] ?? ''}`);
      }
      if (changes.length > 300) break;
    }
    return c.json({ before: old.id, after: newer.id, changes, truncated: changes.length > 300 });
  });

  // Team routes
  app.post('/api/v1/projects/:token/studio/team/invite', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'membership.manage');
    const env = c.env;
    const token = c.req.param('token');
    const body = await jsonObject<{ handle: string; role: string }>(c.req);
    const handle=String(body.handle||'').trim().toLowerCase();
    if(!/^[a-z0-9_.-]{3,48}$/.test(handle)||!['Editor','Reviewer','Viewer'].includes(body.role))throw new HttpError(422,'Provide a valid handle and project role.');
    const invited = await env.DB.prepare(`SELECT id FROM users WHERE handle=?`).bind(handle).first<{ id: string }>();
    if (!invited) throw new HttpError(404, 'Invitation unavailable.');
    if (await roleOf(env.DB, token, invited.id)) throw new HttpError(409, 'User is already a member.');
    const actor=c.get('user' as never) as {id:string}|null;
    const mutationActor=c.get('mutationActor' as never) as any;
    const project=await env.DB.prepare(`SELECT p.organization_id FROM projects p JOIN organizations o ON o.id=p.organization_id WHERE p.token=? AND o.archived_at IS NULL AND o.kind<>'quarantine'`).bind(token).first<any>();
    if(!project)throw new HttpError(404,'Project unavailable.');
    const raw = randomToken(30); const digest = await sha256Hex(raw); const expires = nowUnix() + 86400; const at=nowIso();
    try{
      await atomicMutation(env.DB,`SELECT 1 FROM projects p JOIN organizations o ON o.id=p.organization_id WHERE p.token=? AND o.archived_at IS NULL AND o.kind<>'quarantine'`,[token],[
        env.DB.prepare(`DELETE FROM invitations WHERE project=? AND invited=?`).bind(token, invited.id),
        env.DB.prepare(`INSERT INTO invitations(digest,project,invited,role,expires,created_by) VALUES(?,?,?,?,?,?)`).bind(digest,token,invited.id,body.role,expires,actor?.id??null),
        auditStatement(env.DB,{organizationId:project.organization_id,projectId:token,actorId:actor?.id??null},'project.invitation_created',{type:'invitation',id:invited.id},{role:body.role},uid(),at),
      ],[authorizationGuard(token,mutationActor,'membership.manage')]);
    }catch(error){if(error instanceof MutationPreconditionError)return c.json({detail:'Project access changed. Reload and try again.'},409);throw error;}
    return c.json({ invitation: raw, expires_in_hours: 24 });
  });

  app.delete('/api/v1/projects/:token/studio/team/members/:uid', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'membership.manage');
    const env = c.env; const token = c.req.param('token'); const targetUid = c.req.param('uid');
    const role=(c.get('role' as never) as string)??''; if(role!=='Owner')throw new HttpError(403,'Only owners can remove project members.');
    const targetRole = await roleOf(env.DB, token, targetUid);
    if (!targetRole || targetRole === 'Owner') throw new HttpError(409, 'Cannot remove the project owner or missing member.');
    const actor=c.get('user' as never) as {id:string}|null; const context=c.get('mutationActor' as never) as any;
    try{await atomicMutation(env.DB,`SELECT 1 FROM members WHERE project=? AND user_id=? AND role=?`,[token,targetUid,targetRole],[
      env.DB.prepare(`DELETE FROM invitations WHERE project=? AND (invited=? OR created_by=?)`).bind(token,targetUid,targetUid),
      env.DB.prepare(`DELETE FROM members WHERE project=? AND user_id=? AND role=?`).bind(token,targetUid,targetRole),
      auditStatement(env.DB,{organizationId:String((await env.DB.prepare(`SELECT organization_id FROM projects WHERE token=?`).bind(token).first<any>())?.organization_id??''),projectId:token,actorId:actor?.id??null},'project.member_removed',{type:'member',id:targetUid}),
    ],[authorizationGuard(token,context,'membership.manage')]);}
    catch(error){if(error instanceof MutationPreconditionError)return c.json({detail:'Project access or membership changed. Reload and try again.'},409);throw error;}
    return c.json({ revoked: true });
  });

  app.put('/api/v1/projects/:token/studio/team/members/:uid', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'membership.manage');
    const env = c.env; const token = c.req.param('token'); const targetUid = c.req.param('uid');
    const body = await jsonObject<{ role: string }>(c.req); const role = (c.get('role' as never) as string) ?? '';
    if (role !== 'Owner') throw new HttpError(403, 'Only owners can change member roles.');
    if (!['Editor', 'Reviewer', 'Viewer'].includes(body.role)) throw new HttpError(422, 'Choose Editor, Reviewer or Viewer.');
    const targetRole = await roleOf(env.DB, token, targetUid);
    if (!targetRole || targetRole === 'Owner') throw new HttpError(409, 'Cannot change the owner role or missing member.');
    const actor=c.get('user' as never) as {id:string}|null; const context=c.get('mutationActor' as never) as any;
    try{await atomicMutation(env.DB,`SELECT 1 FROM members WHERE project=? AND user_id=? AND role=?`,[token,targetUid,targetRole],[
      env.DB.prepare(`UPDATE members SET role=? WHERE project=? AND user_id=? AND role=?`).bind(body.role,token,targetUid,targetRole),
      auditStatement(env.DB,{organizationId:String((await env.DB.prepare(`SELECT organization_id FROM projects WHERE token=?`).bind(token).first<any>())?.organization_id??''),projectId:token,actorId:actor?.id??null},'project.member_role_changed',{type:'member',id:targetUid},{from:targetRole,to:body.role}),
    ],[authorizationGuard(token,context,'membership.manage')]);}
    catch(error){if(error instanceof MutationPreconditionError)return c.json({detail:'Project access or membership changed. Reload and try again.'},409);throw error;}
    return c.json({ role: body.role });
  });

  app.post('/api/v1/projects/:token/studio/notifications/:key/read', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.read');
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const user = c.get('user' as never) as { id: string } | null;
    if (!user) throw new HttpError(404,'Notification unavailable.');
    try {
      await atomicMutation(env.DB,'SELECT 1 FROM notices WHERE id=? AND project=? AND recipient=?',
        [key,token,user.id],[
          env.DB.prepare('UPDATE notices SET is_read=1 WHERE id=? AND project=? AND recipient=? AND is_read=0')
            .bind(key,token,user.id)
        ],[authorizationGuard(token,c.get('mutationActor'),'project.read')]);
    } catch(error) {
      if(error instanceof MutationPreconditionError)throw new HttpError(404,'Notification unavailable.');
      throw error;
    }
    return c.json({ read: true });
  });

  // GET /api/v1/projects/:token/studio/items/:key/export/:fmt
  app.get('/api/v1/projects/:token/studio/items/:key/export/:fmt', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const fmt = c.req.param('fmt').toLowerCase();
    const row = await env.DB.prepare(`SELECT * FROM work_items WHERE id=? AND project=?`).bind(key, token).first<any>();
    if (!row) throw new HttpError(404, 'Artifact not found.');
    if (row.kind !== 'Artifact') throw new HttpError(422, 'Choose a technical artifact.');

    const unpacked = unpackWorkItem(row);
    const d = unpacked.body as Record<string, any>;
    const srcVers = Array.isArray(d.basis?.source_versions) ? d.basis.source_versions : [];
    const text = `${d.text || `# ${d.title || key}`}\n\nRevision ${unpacked.version} · ${unpacked.status} · ${unpacked.at}\n` +
      srcVers.map(([sid, ver]: [string, string]) => `Source ${sid} · version ${ver}`).join('\n');

    const download = async (response: Response) => {
      const actor=c.get('mutationActor');
      const organizationId=await env.DB.prepare('SELECT organization_id FROM projects WHERE token=?').bind(token).first<string>('organization_id');
      if(!organizationId)throw new HttpError(404,'Artifact unavailable.');
      await atomicMutation(env.DB,'SELECT 1 FROM work_items WHERE id=? AND project=? AND version=?',
        [key,token,row.version],[
          auditStatement(env.DB,{organizationId,projectId:token,actorId:actor.userId},
            'artifact.exported',{type:'artifact',id:key},{format:fmt,version:row.version})
        ],[authorizationGuard(token,actor,'project.read')]);
      return response;
    };
    const filename = `briefready-${key}-v${unpacked.version}.${fmt}`;
    if (fmt === 'pdf') {
      const pdfBytes = renderPdf(text);
      return download(new Response(pdfBytes, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` },
      }));
    }
    if (fmt === 'docx') {
      const docxBytes = renderDocx(text);
      return download(new Response(docxBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      }));
    }
    if (fmt === 'openapi') {
      if (!d.openapi) throw new HttpError(422, 'OpenAPI export is only available for API design artifacts.');
      return download(new Response(JSON.stringify(d.openapi, null, 2), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${filename}.json"` },
      }));
    }
    if (fmt === 'json') {
      return download(new Response(JSON.stringify(unpacked, null, 2), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${filename}"` },
      }));
    }
    if (fmt === 'csv') {
      const reqPairs: Array<[string, string]> = Array.isArray(d.basis?.requirements) ? d.basis.requirements : [];
      return download(new Response(renderCsv(reqPairs), {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` },
      }));
    }
    if (fmt === 'md' || fmt === 'markdown') {
      return download(new Response(text, {
        status: 200,
        headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` },
      }));
    }
    throw new HttpError(422, `Unsupported export format '${fmt}'.`);
  });

  app.get('/api/v1/projects/:token/studio/interpretations', async (c) => {
    const item = await loadProject(c.env.DB, c.req.param('token'));
    return c.json(interpretations(item));
  });

  app.post('/api/v1/projects/:token/studio/citations', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'citation.create');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<Record<string, any>>(c.req);
    const sourceId = typeof body.source === 'string' ? body.source : '';
    const versionId = typeof body.version === 'string' ? body.version : '';
    const extractionId = typeof body.extraction === 'string' ? body.extraction : '';
    const segmentId = typeof body.segment === 'string' ? body.segment : null;
    const requirementId = typeof body.requirement === 'string' ? body.requirement : '';
    const quote = typeof body.quote === 'string' ? body.quote : '';
    const start = body.start;
    const end = body.end;
    if (!sourceId || sourceId.length > 80 || !versionId || versionId.length > 80 ||
        !extractionId || extractionId.length > 80 || (segmentId && segmentId.length > 80) ||
        !requirementId || requirementId.length > 128 || !quote || quote.length > 10000 ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end - start !== quote.length) {
      throw new HttpError(422, 'Choose a verified source quote and a project requirement.');
    }
    const project = await loadProject(env.DB, token);
    if (!((project.rows ?? []) as Row[]).some((row) => row.id === requirementId)) {
      throw new HttpError(404, 'Requirement not found in this project.');
    }
    const evidenceRow = await env.DB.prepare(
      `SELECT s.id AS source, s.label, v.id AS version, v.version AS version_number,
         v.filename, e.id AS extraction, e.text, g.id AS segment, g.kind AS segment_kind,
         g.start AS segment_start, g.end AS segment_end, g.locator
       FROM sources s
       JOIN source_versions v ON v.id=? AND v.source=s.id AND v.project=s.project
       JOIN source_extractions e ON e.id=? AND e.version=v.id AND e.status IN ('ok','warning')
       LEFT JOIN source_segments g ON g.id=? AND g.extraction=e.id
       WHERE s.id=? AND s.project=? AND s.removed=0`
    ).bind(versionId, extractionId, segmentId, sourceId, token).first<any>();
    if (!evidenceRow) throw new HttpError(404, 'Verified source evidence is unavailable.');
    if (segmentId && !evidenceRow.segment) throw new HttpError(404, 'The selected source segment is unavailable.');
    if (end > evidenceRow.text.length || evidenceRow.text.slice(start, end) !== quote) {
      throw new HttpError(422, 'The quoted text no longer matches the selected extraction.', 'quote_mismatch');
    }
    if (segmentId && (start < Number(evidenceRow.segment_start) || end > Number(evidenceRow.segment_end))) {
      throw new HttpError(422, 'The quote falls outside the selected source segment.', 'segment_mismatch');
    }
    if (body.title !== undefined && (typeof body.title !== 'string' || body.title.length > 160)) {
      throw new HttpError(422, 'Citation title must be 160 characters or fewer.');
    }
    const key = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const evidenceEntry = {
      source: evidenceRow.source,
      version: evidenceRow.version,
      extraction: evidenceRow.extraction,
      segment: evidenceRow.segment,
      kind: evidenceRow.segment_kind,
      quote,
      start,
      end,
      locator: safeJson(evidenceRow.locator, {}),
      label: evidenceRow.label,
      filename: evidenceRow.filename,
      version_number: evidenceRow.version_number,
    };
    const payload = {
      title: (body.title as string | undefined)?.trim() || `Citation: ${quote.slice(0, 60)}`,
      requirement: requirementId,
      evidence: [evidenceEntry],
      ...evidenceEntry,
    };
    const citationAuth = authorizationGuard(token, c.get('mutationActor' as never) as any, 'citation.create');
    await atomicMutation(env.DB,
      `SELECT 1 FROM sources s
       JOIN source_versions v ON v.id=? AND v.source=s.id AND v.project=s.project
       JOIN source_extractions e ON e.id=? AND e.version=v.id AND e.status IN ('ok','warning')
       LEFT JOIN source_segments g ON g.id=? AND g.extraction=e.id
       JOIN entities r ON r.project=s.project AND r.kind='rows' AND r.id=?
       WHERE s.id=? AND s.project=? AND s.removed=0 AND (? IS NULL OR g.id=?)
         AND EXISTS (${citationAuth.sql})`,
      [versionId, extractionId, segmentId, requirementId, sourceId, token, segmentId, segmentId, ...citationAuth.values],
      [
        await workAudit(env.DB,token,actorId,key,1),
        env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Citation', 1, 'linked', JSON.stringify(payload), actorId, now),
        env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(payload), 'linked', actorId, now),
      ]
    );
    return c.json({ id: key, project: token, kind: 'Citation', version: 1, status: 'linked', body: payload, actor: actorId, author: user?.handle ?? null, at: now, stale: false });
  });

  // GET /api/v1/projects/:token/studio/impact/:requirement
  app.get('/api/v1/projects/:token/studio/impact/:requirement', async (c) => {
    const result = await impactOf(c.env.DB, c.req.param('token'), [c.req.param('requirement')]);
    return c.json(result);
  });

  app.get('/api/v1/projects/:token/studio/completeness', async (c) => {
    const item = await loadProject(c.env.DB, c.req.param('token'));
    return c.json(assessCompleteness(item));
  });

  app.get('/api/v1/projects/:token/studio/readiness', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const item = await loadProject(env.DB, token);
    const workResult = await env.DB.prepare(`SELECT id, kind, status, body FROM work_items WHERE project=?`).bind(token).all<any>();
    const work = (workResult.results ?? []).map((r) => ({ ...safeJson(r.body, {}), id: r.id, kind: r.kind, status: r.status, body: safeJson(r.body, {}) }));
    const coverage = assessCompleteness(item);
    return c.json(assessReadiness(item, work as Entry[], coverage));
  });

  app.post('/api/v1/projects/:token/studio/refinements', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.read');
    const body = await jsonObject<{ requirement: string; text?: string }>(c.req);
    const item = await loadProject(c.env.DB, c.req.param('token'));
    const row = ((item.rows ?? []) as Row[]).find((r) => r.id === body.requirement);
    if (!row) throw new HttpError(404, 'Requirement not found.');
    return c.json(refinementProposal(row, body.text));
  });

  // POST /api/v1/projects/:token/studio/requirements/:key/refinements/apply
  app.post('/api/v1/projects/:token/studio/requirements/:key/refinements/apply', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'requirement.submit');
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{ text?: string; proposed?: string; changes?: unknown[]; revision?: number }>(c.req);
    const proposedText = String(body.text ?? body.proposed ?? '').trim();
    if (!proposedText || proposedText.length > 1000) throw new HttpError(422, 'Provide refined wording of up to 1,000 characters.');

    const item = await loadProject(env.DB, token);
    const row = ((item.rows ?? []) as Row[]).find((r) => r.id === key);
    if (!row) throw new HttpError(404, 'Requirement not found.');
    if (body.revision !== undefined && body.revision !== item.revision) {
      throw new HttpError(409, 'Project changed. Reload before applying.');
    }
    const previous = row.answer || '';
    if (previous === proposedText) throw new HttpError(409, 'Wording is unchanged.');

    // Keep the approved/current requirement untouched while its revision is
    // pending. The proposed wording lives on the revision record until a
    // reviewer approves it.
    let previousState: Record<string, unknown> = {
      answer: row.answer ?? '',
      status: row.status ?? 'missing',
      lifecycle: row.lifecycle ?? 'Unreviewed',
      phase: row.phase ?? 'Unscheduled',
      owner: row.owner ?? '',
      origin: row.origin ?? '',
      decisionOrigin: row.decisionOrigin ?? '',
      intent: row.intent ?? '',
    };

    const revId = uid();
    const now = nowIso();
    const actorId = user?.id ?? null;
    const statements: D1PreparedStatement[] = [];
    const preconditions: Array<{ sql: string; values: Array<string | number | null> }> = [];
    const previousRevisionId = String(row.refinement_revision || '');
    if (previousRevisionId) {
      const previousRevision = await env.DB.prepare(
        `SELECT version, status, body FROM work_items
         WHERE id=? AND project=? AND kind='Requirement revision'`
      ).bind(previousRevisionId, token).first<{ version: number; status: string; body: string }>();
      if (!previousRevision || !['submitted', 'under_review'].includes(previousRevision.status)) {
        throw new HttpError(409, 'The existing pending revision is unavailable. Reload before applying another refinement.');
      }
      const oldBody = safeJson(previousRevision.body, null) as Record<string, any> | null;
      if (!oldBody || oldBody.requirement !== key || typeof oldBody.proposed !== 'string') {
        throw new HttpError(409, 'The existing pending revision no longer matches this requirement.');
      }
      if (oldBody.previous_state && typeof oldBody.previous_state === 'object') {
        previousState = oldBody.previous_state as Record<string, unknown>;
      }
      const nextVersion = Number(previousRevision.version) + 1;
      const supersededBody = {
        ...oldBody,
        superseded_by: revId,
        review_rationale: 'Superseded by a newer pending revision.',
        reviewed_by: actorId,
        reviewed_at: now,
      };
      preconditions.push({
        sql: `SELECT 1 FROM work_items WHERE id=? AND project=? AND kind='Requirement revision'
          AND version=? AND status=? AND json_extract(body,'$.requirement')=? AND json_extract(body,'$.proposed')=?`,
        values: [previousRevisionId, token, Number(previousRevision.version), previousRevision.status, key, oldBody.proposed],
      });
      statements.push(
        env.DB.prepare(`UPDATE work_items SET status='superseded', version=?, body=?, actor=?, at=?
          WHERE id=? AND project=? AND kind='Requirement revision' AND version=? AND status=?`)
          .bind(nextVersion, JSON.stringify(supersededBody), actorId, now, previousRevisionId, token, Number(previousRevision.version), previousRevision.status),
        env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`)
          .bind(previousRevisionId, nextVersion, JSON.stringify(supersededBody), 'superseded', actorId, now)
      );
    }
    const revBody = {
      title: `Refinement for ${row.title}`,
      requirement: key,
      previous,
      previous_state: previousState,
      proposed: proposedText,
      changes: body.changes ?? [],
    };

    row.refinement_revision = revId;

    statements.push(
      await workAudit(env.DB,token,actorId,revId,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(revId, token, 'Requirement revision', 1, 'submitted', JSON.stringify(revBody), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(revId, 1, JSON.stringify(revBody), 'submitted', actorId, now),
    );
    await saveProject(env.DB, item, `Refinement applied to ${row.title}`, previous, proposedText, undefined, {
      actor: c.get('mutationActor').userId,
      preconditions,
      statements,
    });

    return c.json({
      revision: revId,
      lifecycle: row.lifecycle,
      previous,
      unresolved: unresolvedPlaceholders(proposedText),
      message: 'Refinement applied as a pending revision for review.',
    });
  });

  app.get('/api/v1/projects/:token/studio/traceability', async (c) => {
    const item = await loadProject(c.env.DB, c.req.param('token'));
    return c.json(await traceabilityMatrix(item, c.env.DB));
  });

  // GET /api/v1/projects/:token/studio/items/:key/diff/:before/:after
  app.get('/api/v1/projects/:token/studio/items/:key/diff/:before/:after', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const key = c.req.param('key');
    const before = c.req.param('before');
    const after = c.req.param('after');
    const vBefore = await env.DB.prepare(
      `SELECT v.body FROM work_versions v JOIN work_items i ON i.id=v.item
       WHERE v.item=? AND v.version=? AND i.project=?`
    ).bind(key, Number(before), token).first<{ body: string }>();
    const vAfter = await env.DB.prepare(
      `SELECT v.body FROM work_versions v JOIN work_items i ON i.id=v.item
       WHERE v.item=? AND v.version=? AND i.project=?`
    ).bind(key, Number(after), token).first<{ body: string }>();
    if (!vBefore || !vAfter) throw new HttpError(404, 'Version not found.');
    const bLines = JSON.stringify(safeJson(vBefore.body, {}), null, 2).split('\n');
    const aLines = JSON.stringify(safeJson(vAfter.body, {}), null, 2).split('\n');
    const lines: string[] = [];
    const maxLen = Math.max(bLines.length, aLines.length);
    for (let i = 0; i < maxLen; i++) {
      if (bLines[i] !== aLines[i]) {
        lines.push(`- ${bLines[i] ?? ''}`);
        lines.push(`+ ${aLines[i] ?? ''}`);
      }
      if (lines.length >= 300) break;
    }
    return c.json({ item: key, before: Number(before), after: Number(after), lines, truncated: lines.length >= 300 });
  });

  // GET /api/v1/projects/:token/studio/precedence
  app.get('/api/v1/projects/:token/studio/precedence', async (c) => {
    const env = c.env;
    const token = c.req.param('token');
    const precRow = await env.DB.prepare(
      `SELECT * FROM work_items WHERE project=? AND kind='Source precedence' ORDER BY at LIMIT 1`
    ).bind(token).first<any>();
    const record = precRow ? unpackWorkItem(precRow) : null;
    const order: string[] = record ? ((record.body as any).order ?? []) : [];
    const rankMap = new Map(order.map((s, i) => [s, i + 1]));

    const srcRows = await env.DB.prepare(
      `SELECT id, label, removed, current_version_id FROM sources WHERE project=? ORDER BY id`
    ).bind(token).all<any>();
    const sources = (srcRows.results ?? []).map((s) => ({
      id: s.id,
      label: s.label,
      removed: s.removed,
      current_version_id: s.current_version_id,
      rank: rankMap.get(s.id) ?? null,
    }));

    return c.json({
      sources,
      record,
      note: 'Precedence is what the project states; it is never inferred from a newer file or from an AI suggestion. It is shown on comparison findings as a hint only.',
    });
  });

  // POST /api/v1/projects/:token/studio/precedence
  app.post('/api/v1/projects/:token/studio/precedence', async (c) => {
    requireCap((c.get('role' as never) as string) ?? '', 'project.update');
    const env = c.env;
    const token = c.req.param('token');
    const user = c.get('user' as never) as { id: string; handle: string } | null;
    const body = await jsonObject<{ sources?: string[]; order?: string[]; note?: string }>(c.req);
    const order = body.sources ?? body.order ?? [];
    if (!Array.isArray(order) || order.length === 0) throw new HttpError(422, 'Select at least one source.');

    const srcRows = await env.DB.prepare(`SELECT id FROM sources WHERE project=? AND removed=0`).bind(token).all<{ id: string }>();
    const validIds = new Set((srcRows.results ?? []).map((r) => r.id));
    for (const s of order) {
      if (!validIds.has(s)) throw new HttpError(422, `Unknown source '${s}'.`);
    }

    const existing = await env.DB.prepare(
      `SELECT * FROM work_items WHERE project=? AND kind='Source precedence' ORDER BY at LIMIT 1`
    ).bind(token).first<any>();
    const payload = { title: 'Authoritative source precedence', order, note: body.note ?? '' };
    const now = nowIso();
    const actorId = user?.id ?? null;

    const guard=authorizationGuard(token,c.get('mutationActor' as never) as any,'project.update');
    const liveSources={sql:`SELECT 1 WHERE NOT EXISTS (
      SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
        SELECT 1 FROM sources s WHERE s.project=? AND s.id=j.value AND s.removed=0))`,
      values:[JSON.stringify(order),token]};
    if (existing) {
      const nextVer = Number(existing.version) + 1;
      await atomicMutation(env.DB,'SELECT 1 FROM work_items WHERE project=? AND id=? AND version=?',[token,existing.id,existing.version],[
        await workAudit(env.DB,token,actorId,existing.id,nextVer),
        env.DB.prepare(`UPDATE work_items SET body=?, status='set', version=?, actor=?, at=? WHERE id=?`).bind(JSON.stringify(payload), nextVer, actorId, now, existing.id),
        env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(existing.id, nextVer, JSON.stringify(payload), 'set', actorId, now),
      ],[guard,liveSources]);
      return c.json({ id: existing.id, project: token, kind: 'Source precedence', version: nextVer, status: 'set', body: payload, actor: actorId, at: now });
    }

    const key = uid();
    await atomicMutation(env.DB,`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM work_items WHERE project=? AND kind='Source precedence')`,[token],[
      await workAudit(env.DB,token,actorId,key,1),
      env.DB.prepare(`INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?)`).bind(key, token, 'Source precedence', 1, 'set', JSON.stringify(payload), actorId, now),
      env.DB.prepare(`INSERT INTO work_versions VALUES(?,?,?,?,?,?)`).bind(key, 1, JSON.stringify(payload), 'set', actorId, now),
    ],[guard,liveSources]);
    return c.json({ id: key, project: token, kind: 'Source precedence', version: 1, status: 'set', body: payload, actor: actorId, at: now });
  });
}
