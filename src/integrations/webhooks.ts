import { Env } from '../types';
import { bounded, check, numeric, Connection, configured } from './contracts';
import { history, version } from './service';
import { atomicMutation } from '../mutations';
import { sha256Hex } from '../crypto';

export async function githubWebhook(e: Env, r: Request) {
  check(configured(e, 'github'), 'GitHub disabled.', 503);
  const h = r.headers,
    signature = h.get('X-Hub-Signature-256') || '',
    delivery = h.get('X-GitHub-Delivery') || '',
    event = h.get('X-GitHub-Event');
  check(/^sha256=[0-9a-f]{64}$/i.test(signature), 'Invalid signature.', 401);
  check(
    /^[\w-]{1,100}$/.test(delivery) &&
      ['issues', 'installation', 'installation_repositories'].includes(event || ''),
  );
  const raw = await bounded(r.body);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(e.GH_WEBHOOK_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  check(
    await crypto.subtle.verify(
      'HMAC',
      key,
      Uint8Array.from(signature.slice(7).match(/../g)!, (x) => parseInt(x, 16)),
      raw,
    ),
    'Invalid signature.',
    401,
  );
  let text: string, b: any;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    b = JSON.parse(text);
  } catch {
    check(false, 'Malformed event.', 400);
  }
  const installation = numeric(b?.installation?.id),
    digest = await sha256Hex(text),
    db = e.DB;
  const issue = event === 'issues',
    remove = event === 'installation_repositories';
  if (issue)
    check(
      b.issue &&
        !b.issue.pull_request &&
        ['opened', 'edited', 'closed', 'reopened', 'deleted', 'transferred'].includes(b.action),
    );
  else
    check(
      !b.issue &&
        (remove
          ? b.action === 'removed' && Array.isArray(b.repositories_removed)
          : ['deleted', 'suspend', 'new_permissions_accepted'].includes(b.action)),
    );
  const ids = issue
    ? [numeric(b.repository?.id)]
    : remove
      ? b.repositories_removed.map((x: any) => numeric(x.id))
      : null;
  const rows = await db
    .prepare(
      "SELECT * FROM delivery_connections WHERE provider='github' AND installation=? AND state='active' LIMIT 21",
    )
    .bind(installation)
    .all<Connection>();
  check(rows.results.length <= 20, 'Installation exceeds local processing cap.', 503);
  const targets = rows.results.filter((c) => !ids || ids.includes(c.destination_id));
  check(targets.length, 'Unavailable.', 404);
  for (const c of targets) {
    const receipt = () =>
      db
        .prepare(
          'SELECT digest FROM delivery_receipts WHERE connection_id=? AND (delivery=? OR digest=?) ORDER BY delivery=? DESC LIMIT 1',
        )
        .bind(c.id, delivery, digest, delivery)
        .first<any>();
    const existing = await receipt();
    if (existing) {
      check(existing.digest === digest, 'Conflicting delivery.', 409);
      continue;
    }
    const link = issue
      ? await db
          .prepare('SELECT * FROM delivery_links WHERE connection_id=? AND external_id=? AND external_key=?')
          .bind(c.id, numeric(b.issue.id), numeric(b.issue.number))
          .first<any>()
      : null;
    if (issue && !link) continue;
    const g = version(c);
    try {
      await atomicMutation(
        db,
        g.sql,
        g.values,
        [
          db.prepare(
            'DELETE FROM delivery_receipts WHERE rowid IN (SELECT rowid FROM delivery_receipts WHERE received<unixepoch()-604800 LIMIT 50)',
          ),
          db.prepare('INSERT INTO delivery_receipts VALUES(?,?,?,unixepoch())').bind(c.id, delivery, digest),
          issue
            ? db
                .prepare(
                  "UPDATE delivery_jobs SET state=CASE WHEN state='sending' THEN state ELSE 'queued' END,dirty=1 WHERE operation_id=? AND kind='sync'",
                )
                .bind(link.operation_id)
            : db
                .prepare(
                  "UPDATE delivery_connections SET state='paused',version=version+1,updated=unixepoch() WHERE id=?",
                )
                .bind(c.id),
          ...history(e, c, null, issue ? 'integration.webhook' : 'integration.paused', link),
        ],
        [
          {
            sql: 'SELECT 1 WHERE (SELECT count(*) FROM delivery_receipts WHERE received>=unixepoch()-604800)<10000',
            values: [],
          },
        ],
      );
    } catch (error) {
      // A parallel handler may have committed this delivery after the first read.
      const raced = await receipt();
      if (!raced) throw error;
      check(raced.digest === digest, 'Conflicting delivery.', 409);
    }
  }
  return { received: true };
}
