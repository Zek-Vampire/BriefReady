import { auditStatement, AuditAction } from '../audit';
import { MutationActor, authorizationGuard, MutationGuard } from '../mutation-auth';
import { atomicMutation } from '../mutations';
import { uid, sha256Hex, nowUnix } from '../crypto';
import { Env, Row, Entry } from '../types';
import { applies } from '../work';
import {
  Connection,
  check,
  ApprovedTask,
  Transport,
  RemoteError,
  DeliveryAdapter,
  ExternalTask,
  configured,
} from './contracts';
import { Github, githubBody } from './github';
import { Jira, jiraBody, jiraToken } from './jira';

export type Actor = MutationActor & { sessionDigest: string; userId: string };
export function permission(project: string, a: Actor, cap: string) {
  const g = authorizationGuard(project, { ...a, personal: false }, 'integration.' + cap);
  if (cap === 'manage') g.sql += " AND om.role IN ('Owner','Admin')";
  return g;
}
export function version(c: Connection) {
  return {
    sql: 'SELECT 1 FROM delivery_connections WHERE id=? AND project=? AND version=? AND state=?',
    values: [c.id, c.project, c.version, c.state],
  };
}
export function history(
  e: Env,
  c: Connection,
  actor: string | null,
  action: Extract<AuditAction, `integration.${string}`>,
  l?: any,
  result?: ExternalTask,
) {
  const id = uid(),
    status = result?.status ?? l?.external_status ?? null,
    external = result?.id ?? l?.external_id ?? null;
  return [
    e.DB.prepare('INSERT INTO delivery_events VALUES(?,?,?,?,?,?,?,?,?,unixepoch())').bind(
      id,
      c.id,
      actor,
      action,
      l?.operation_id ?? null,
      external,
      l?.external_status ?? null,
      status,
      l?.approved_hash ?? null,
    ),
    auditStatement(
      e.DB,
      { organizationId: c.organization_id, projectId: c.project, actorId: actor },
      action,
      { type: 'integration', id: c.id },
      {
        provider: c.provider,
        site: c.external_site,
        destination: c.destination_id,
        connection: c.id,
        operation: l?.operation_id,
        hash: l?.approved_hash,
        requirement: l?.requirement_id,
        previous: l?.external_status,
        status,
        external,
        service: !actor,
      },
      id,
    ),
  ];
}
export async function basis(e: Env, project: string, id: string, op: string) {
  const db = e.DB;
  const rev = await db
    .prepare('SELECT revision FROM projects WHERE token=?')
    .bind(project)
    .first<number>('revision');
  const rows = (
    await db
      .prepare("SELECT id,body FROM entities WHERE project=? AND kind='rows'")
      .bind(project)
      .all<{ id: string; body: string }>()
  ).results;
  const map = new Map(rows.map((x) => [x.id, JSON.parse(x.body) as Row]));
  const r = map.get(id);
  check(r, 'Requirement unavailable.', 404);
  check(
    r.id === id &&
      r.lifecycle === 'Confirmed' &&
      r.answer?.trim() &&
      r.title?.trim() &&
      !r.mergedInto &&
      !r.refinement_revision &&
      !['Future phase', 'Deferred'].includes(r.phase) &&
      r.intent !== 'Excluded' &&
      applies(r, map),
    'Select a current approved requirement without pending changes.',
    409,
  );
  const revision = typeof r.approved_revision === 'string' ? r.approved_revision : null;
  const guards: MutationGuard[] = [
    {
      sql: "SELECT 1 FROM projects p JOIN entities x ON p.token=x.project WHERE p.token=? AND p.revision=? AND x.kind='rows' AND x.id=? AND x.body=? AND NOT EXISTS(SELECT 1 FROM work_items WHERE project=p.token AND kind='Requirement revision' AND status IN ('submitted','under_review') AND json_extract(body,'$.requirement')=?)",
      values: [project, rev, id, rows.find((x) => x.id === id)!.body, id],
    },
  ];
  if (revision)
    guards.push({
      sql: "SELECT 1 FROM work_items WHERE id=? AND project=? AND kind='Requirement revision' AND status='approved' AND json_extract(body,'$.requirement')=? AND trim(json_extract(body,'$.proposed'))=?",
      values: [revision, project, id, r.answer.trim()],
    });
  const records = (
    await db
      .prepare(
        "SELECT body FROM entities WHERE project=? AND kind='records' AND json_extract(body,'$.kind')='Criterion' AND json_extract(body,'$.related')=? AND json_extract(body,'$.state')='Confirmed' AND coalesce(json_extract(body,'$.stale'),0)=0 ORDER BY id LIMIT 51",
      )
      .bind(project, id)
      .all<{ body: string }>()
  ).results;
  guards.push({
    sql: `SELECT 1 WHERE (SELECT json_group_array(body) FROM
 (SELECT body FROM entities WHERE project=? AND kind='records' AND json_extract(body,'$.kind')='Criterion'
 AND json_extract(body,'$.related')=? AND json_extract(body,'$.state')='Confirmed' AND coalesce(json_extract(body,'$.stale'),0)=0 ORDER BY id LIMIT 51))=?
 `,
    values: [project, id, JSON.stringify(records.map((x) => x.body))],
  });
  const criteria = records.map((x) => (JSON.parse(x.body) as Entry).title);
  check(
    criteria.every((x) => typeof x === 'string' && x.trim()) &&
      criteria.length <= 50 &&
      r.title.length <= 255 &&
      JSON.stringify(criteria).length + r.answer.length < 16000,
    'Approved content exceeds delivery limits.',
  );
  const data = { requirementId: id, title: r.title, description: r.answer, criteria, revision };
  const task: ApprovedTask = {
    ...data,
    operationId: op,
    approvedHash: await sha256Hex(JSON.stringify(data)),
  };
  return { task, guards, rev };
}
export function payload(c: Connection, t: ApprovedTask) {
  return c.provider === 'github' ? githubBody(t) : jiraBody(c, t);
}
export async function previewProof(
  e: Env,
  c: Connection,
  a: Actor,
  task: ApprovedTask,
  rev: number | null,
  expires: number,
) {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(e.BRIEFREADY_CSRF_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    text.encode(
      JSON.stringify(['preview-v1', a.sessionDigest, c.id, c.version, rev, expires, task, payload(c, task)]),
    ),
  );
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function publish(e: Env, c: Connection, a: Actor, b: any) {
  check(b.confirm === true && typeof b.operation === 'string' && /^[a-f0-9]{32}$/.test(b.operation));
  const { task, guards, rev } = await basis(e, c.project, b.requirement, b.operation);
  check(task.approvedHash === b.hash && rev === b.revision, 'Approval changed. Preview again.', 409);
  check(
    Number.isInteger(b.expires) &&
      b.expires > nowUnix() &&
      b.proof === (await previewProof(e, c, a, task, rev, b.expires)),
    'Preview expired or changed.',
    409,
  );
  const db = e.DB,
    digest = await sha256Hex(JSON.stringify(payload(c, task)));
  const link = { operation_id: b.operation, approved_hash: b.hash, requirement_id: b.requirement };
  const g = permission(c.project, a, 'publish');
  const daily = quota(c, a, 'integration.intent', 10);
  check(
    await db
      .prepare(daily.sql)
      .bind(...daily.values)
      .first(),
    'Daily publication quota reached.',
    429,
  );
  await atomicMutation(
    db,
    g.sql,
    g.values,
    [
      db
        .prepare(
          "INSERT INTO delivery_links(id,project,connection_id,requirement_id,approved_hash,operation_id,snapshot,state,created,updated) VALUES(?,?,?,?,?,?,?,'pending',unixepoch(),unixepoch())",
        )
        .bind(uid(), c.project, c.id, b.requirement, b.hash, b.operation, JSON.stringify(task)),
      db
        .prepare(
          "INSERT INTO delivery_jobs(operation_id,digest,kind,state,actor,session,due,started) VALUES(?,?,'create','queued',?,?,unixepoch(),unixepoch())",
        )
        .bind(b.operation, digest, a.userId, a.sessionDigest),
      ...history(e, c, a.userId, 'integration.intent', link),
    ],
    [
      version(c),
      ...guards,
      {
        sql: 'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM delivery_links WHERE connection_id=? AND requirement_id=?)',
        values: [c.id, b.requirement],
      },
      {
        sql: 'SELECT 1 WHERE (SELECT count(*) FROM delivery_links WHERE connection_id=?)<500',
        values: [c.id],
      },
      reservationClear(c,b.requirement),daily,
    ],
  );
}
export function quota(c: Connection, a: Actor|null, action: string, n: number) {
  return {
    sql: 'SELECT 1 WHERE (SELECT count(*) FROM delivery_events v JOIN delivery_connections d ON d.id=v.connection_id WHERE v.action=? AND v.at>unixepoch()-86400 HAVING count(*)<? AND total(d.project=?)<? AND total(v.actor=?)<?) IS NOT NULL',
    values: [action, n * 10, c.project, n, a?.userId??null, n * 2],
  };
}
export interface ServiceRead {kind:"service"; generation:string}
export function delegation(c:Connection, generation:string){
 return {sql:"SELECT 1 FROM delivery_authorized WHERE id=? AND grant_generation=? AND version=? AND project=? AND destination_id=? AND external_site=?",values:[c.id,generation,c.version,c.project,c.destination_id,c.external_site]}
}
export function syncOnly(e:Env,c:Connection,principal:Actor|ServiceRead,op:string,send:Transport){
 return processJob(e,c,principal,op,'sync',send)
}
export async function processJob(
  e: Env,
  c: Connection,
  principal: Actor|ServiceRead,
  op: string,
  kind: 'create' | 'sync' | 'reconcile',
  send: Transport,
) {
  const service='kind' in principal
  check(!service||kind==='sync','Read-only authorization.',403)
  const a=service?null:principal,actorId=a?.userId??null
  const db = e.DB;
  check(configured(e, c.provider), 'Provider disabled.', 503);
  const l = await db
    .prepare(
      'SELECT l.*,j.kind,j.state job,j.actor,j.session,j.digest,j.due,j.lease,j.attempt,j.started FROM delivery_links l JOIN delivery_jobs j USING(operation_id) WHERE connection_id=? AND operation_id=?',
    )
    .bind(c.id, op)
    .first<any>();
  check(l, 'Link unavailable.', 404);
  const create = kind === 'create',
    sync = kind === 'sync',
    now = nowUnix();
  const abandoned = l.job === 'sending' && l.lease <= now;
  check(sync ? l.external_id : !l.external_id, 'Wrong operation for this link.', 409);
  check(l.job !== 'sending' || abandoned, 'Already processing.', 409);
  check(l.due <= now, 'Wait for provider cooldown.', 429);
  const guards = [version(c), service?delegation(c,principal.generation):permission(c.project, principal, create ? 'publish' : sync ? 'sync' : 'review')];
  if(sync){
   // A disconnect cancels pending work. Reconnect keeps the original link, so one
   // explicit manual read may resume a cancelled read. Service work never revives it.
   check(l.state==='linked'&&l.kind==='sync'&&(!service||l.job!=='cancelled'&&l.job!=='failed'&&l.attempt<3),'No eligible read.',409)
   guards.push({sql:"SELECT 1 FROM delivery_links WHERE operation_id=? AND connection_id=? AND project=? AND state='linked' AND external_id=? AND external_key=?",values:[op,c.id,c.project,l.external_id,l.external_key]})
  }
  const task = JSON.parse(l.snapshot) as ApprovedTask;
  if (create) {
    check(
      l.kind === 'create' &&
        ['queued', 'retryable'].includes(l.job) &&
        a&&l.actor === a.userId &&
        l.session === a.sessionDigest &&
        l.attempt < 3 &&
        now - l.started < 86400,
      'Reconciliation required.',
      409,
    );
    const current = await basis(e, c.project, l.requirement_id, op);
    check(
      current.task.approvedHash === task.approvedHash &&
        l.digest === (await sha256Hex(JSON.stringify(payload(c, task)))),
      'Approved content changed.',
      409,
    );
    guards.push(...current.guards);
  } else if (!sync) check(l.job === 'uncertain' || abandoned, 'No uncertain delivery.', 409);
  const q = quota(c, a, 'integration.sending', 40);
  check(
    await db
      .prepare(q.sql)
      .bind(...q.values)
      .first(),
    'Daily delivery quota reached.',
    429,
  );
  const nonce = uid();
  await atomicMutation(
    db,
    'SELECT 1 FROM delivery_jobs WHERE operation_id=? AND state=? AND lease=? AND attempt=? AND kind=? AND due<=unixepoch()',
    [op, l.job, l.lease, l.attempt,l.kind],
    [
      db
        .prepare(
          "UPDATE delivery_jobs SET state='sending',kind=?,nonce=?,attempt=attempt+1,lease=unixepoch()+60,dirty=0 WHERE operation_id=?",
        )
        .bind(kind, nonce, op),
      ...history(e, c, actorId, 'integration.sending', l),
    ],
    [...guards, q],
  );
  const lease = {
    sql: "SELECT 1 FROM delivery_jobs WHERE operation_id=? AND nonce=? AND state='sending' AND lease>unixepoch()",
    values: [op, nonce],
  };
  let complete = false;
  try {
    // Discovery, minting and metadata calls can outlive a grant. Recheck at the
    // final issue POST boundary too, without holding a database transaction.
    const transport: Transport = async (url, init) => {
      if(service&&init.method!=='GET'){
       check(init.method==='POST'&&(url==='https://auth.atlassian.com/oauth/token'||/^https:\/\/api\.github\.com\/app\/installations\/\d+\/access_tokens$/.test(url)),'Read-only operation.',403)
      }
      if (service||init.method === 'POST' && /\/issues?$/.test(url)) {
        await atomicMutation(db, lease.sql, lease.values, [], guards);
      }
      return send(url, init);
    };
    const adapter: DeliveryAdapter =
      c.provider === 'github'
        ? new Github(e, transport, undefined, c)
        : new Jira(transport, await jiraToken(e, c, transport,[...guards,lease]), c);
    let result: ExternalTask;
    if (create) result = await adapter.createTask(task);
    else if (sync) result = await adapter.getTask(l.external_id, l.external_key);
    else {
      const matches = await adapter.reconcile(op);
      check(matches.length === 1, 'No unique match. Review the provider before reconciling again.', 409);
      result = await adapter.getTask(matches[0].id, matches[0].key);
    }
    complete = true;
    check(
      !l.external_updated || Date.parse(result.updatedAt!) >= Date.parse(l.external_updated),
      'Older provider result ignored.',
      409,
    );
    await atomicMutation(
      db,
      lease.sql,
      lease.values,
      [
        db
          .prepare(
            "UPDATE delivery_links SET external_id=?,external_key=?,external_url=?,external_status=?,external_updated=?,verified=unixepoch(),state='linked',updated=unixepoch() WHERE operation_id=?",
          )
          .bind(result.id, result.key, result.url, result.status, result.updatedAt, op),
        db
          .prepare(
            "UPDATE delivery_jobs SET state=CASE WHEN dirty THEN 'queued' ELSE 'linked' END,kind='sync',lease=0,session=NULL,due=unixepoch()+10,attempt=0 WHERE operation_id=?",
          )
          .bind(op),
        ...history(
          e,
          c,
          actorId,
          create ? 'integration.linked' : sync ? 'integration.sync' : 'integration.reconcile',
          l,
          result,
        ),
      ],
      guards,
    );
    return result;
  } catch (err) {
    const code = !complete && err instanceof RemoteError ? err.remote : 0;
    const pause = [401, 403, 404].includes(code);
    const retry = ((create && code === 429) || (sync && !pause)) && l.attempt < 2;
    const state = retry ? 'retryable' : sync ? 'failed' : 'uncertain';
    const delay =
      retry || code === 429
        ? Math.max(err instanceof RemoteError ? err.delay : 30,Math.min(3600,30*2**Math.min(7,l.attempt))) + Math.floor(Math.random() * 10)
        : 0;
    await atomicMutation(
      db,
      lease.sql,
      lease.values,
      [
        db
          .prepare('UPDATE delivery_jobs SET state=?,lease=0,due=unixepoch()+? WHERE operation_id=?')
          .bind(state, delay, op),
        ...(!sync && !retry
          ? [db.prepare("UPDATE delivery_links SET state='uncertain' WHERE operation_id=?").bind(op)]
          : []),
        ...(pause
          ? [
              db
                .prepare("UPDATE delivery_connections SET state='reauth',version=version+1 WHERE id=?")
                .bind(c.id),
            ]
          : []),
        ...(pause ? history(e, c, null, 'integration.paused', l) : []),
        ...history(
          e,
          c,
          null,
          retry ? 'integration.retryable' : sync ? 'integration.failed' : 'integration.uncertain',
          l,
        ),
      ],
      service?guards:[version(c)],
    ).catch(() => {}); // Expired leases remain reconciliation-only for creates.
    if (err instanceof RemoteError) throw err;
    check(
      false,
      sync ? 'Sync failed. Review connection.' : 'Delivery uncertain. Reconcile without republishing.',
      409,
    );
  }
}

// Imported mappings never authorize creation. Unattributed history blocks the
// entire destination until an operator can recover the original identity.
export function reservationClear(c:Connection,id:string){
 return {sql:`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM delivery_restore_intents WHERE project=? AND provider=? AND external_site=? AND destination_id=? AND requirement_id=?)
 AND NOT EXISTS (SELECT 1 FROM delivery_legacy WHERE project=? AND (provider IS NULL OR provider=?) AND (site IS NULL OR site=?) AND (destination IS NULL OR destination=?))`,
 values:[c.project,c.provider,c.external_site,c.destination_id,id,c.project,c.provider,c.external_site,c.destination_id]}
}

export async function attachRestored(e:Env,c:Connection,a:Actor,operation:string,send:Transport){
 const db=e.DB
 const match={sql:`SELECT * FROM delivery_restore_intents WHERE organization_id=? AND project=? AND provider=? AND external_site=? AND destination_id=? AND operation_id=?`,values:[c.organization_id,c.project,c.provider,c.external_site,c.destination_id,operation]}
 const m=await db.prepare(match.sql).bind(...match.values).first<any>()
 check(m,'Restored mapping unavailable.',404)
 check(m.state==='unverified'&&m.external_id,'Uncertain or previously attached mapping. Publication remains blocked.',409)
 const g=permission(c.project,a,'manage')
 const guards=[version(c),{sql:match.sql+" AND state='unverified' AND external_id=? AND requirement_id=? AND approved_hash=? AND id=?",values:[...match.values,m.external_id,m.requirement_id,m.approved_hash,m.id]}]
 const q=quota(c,a,'integration.sending',40)
 await atomicMutation(db,g.sql,g.values,history(e,c,a.userId,'integration.sending',m),[...guards,q])
 const adapter=c.provider==='github'?new Github(e,send,undefined,c):new Jira(send,await jiraToken(e,c,send,[g,...guards]),c)
 const matches=await adapter.reconcile(operation)
 check(matches.length===1&&matches[0].id===m.external_id,'Unique original issue not verified. Publication remains blocked.',409)
 const result=await adapter.getTask(m.external_id,matches[0].key,operation)
 check(result.id===m.external_id,'Provider identity changed.',409)
 await atomicMutation(db,g.sql,g.values,[
 db.prepare("UPDATE delivery_restore_intents SET state='verified' WHERE id=?").bind(m.id),
 db.prepare(`INSERT INTO delivery_links(id,project,connection_id,requirement_id,approved_hash,operation_id,snapshot,external_id,external_key,external_url,external_status,external_updated,verified,state,created,updated)
 VALUES(?,?,?,?,?,?,'{}',?,?,?,?,?,unixepoch(),'linked',unixepoch(),unixepoch())`).bind(uid(),c.project,c.id,m.requirement_id,m.approved_hash,operation,result.id,result.key,result.url,result.status,result.updatedAt),
 db.prepare("INSERT INTO delivery_jobs(operation_id,digest,kind,state,due,started) VALUES(?,?,'sync','linked',unixepoch()+10,unixepoch())").bind(operation,m.approved_hash),
 ...history(e,c,a.userId,'integration.attached',m,result)
 ],guards)
 return result
}
