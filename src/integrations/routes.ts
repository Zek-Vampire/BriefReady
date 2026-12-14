import {grantSync} from './scheduler'
import {manageHook,receiveJira} from './registration'
import {jiraProfile} from './jira-profile'
import { Context } from 'hono';
import { AppHono, AppVariables, Env } from '../types';
import { HttpError, CAPS } from '../services';
import { jsonObject, RequestBodyError } from '../util';
import { atomicMutation, MutationPreconditionError } from '../mutations';
import { verifyPassword, uid, nowUnix } from '../crypto';
import {
  Actor,
  previewProof,reservationClear,attachRestored,
  basis,
  history,
  payload,
  permission,
  processJob,syncOnly,
  publish,
  version,
} from './service';
import { oauth, callback } from './oauth';
import { configured, check, Connection, Transport } from './contracts';
import { githubWebhook } from './webhooks';
import { jiraScopes } from './jira';
type C = Context<{ Bindings: Env; Variables: AppVariables }>;
export function registerIntegrations(
  app: AppHono,
  limit: (db: D1Database, key: string, n: number, seconds: number) => Promise<boolean>,
  send: Transport = (url, init) => fetch(url, init),
) {
  async function protect(fn: () => Promise<Response>) {
    try {
      return await fn();
    } catch (err) {
      if (
        err instanceof HttpError ||
        err instanceof MutationPreconditionError ||
        err instanceof RequestBodyError
      )
        throw err;
      if (err instanceof Error && err.message.includes('UNIQUE constraint'))
        throw new HttpError(409, 'Already reserved.');
      throw new HttpError(503, 'Delivery unavailable. Check configuration or reconcile.');
    }
  }
  async function route(c: C, step: string) {
    return protect(async () => {
      const e = c.env,
        db = e.DB,
        a = c.get('mutationActor') as Actor,
        project = c.req.param('token')!;
      check(a.userId && a.sessionDigest, 'Sign in to use delivery.', 401);
      const cap =
        step === 'list'
          ? 'read'
          : step === 'sync'
            ? 'sync'
            : step === 'review' || step === 'reconcile'
              ? 'review'
              : ['preview', 'publish', 'retry'].includes(step)
                ? 'publish'
                : 'manage';
      const g = permission(project, a, cap);
      check(
        await db
          .prepare(g.sql)
          .bind(...g.values)
          .first(),
        'Insufficient delivery permissions.',
        403,
      );
      const org = await db
        .prepare('SELECT organization_id FROM projects WHERE token=?')
        .bind(project)
        .first<string>('organization_id');
      check(org, 'Project unavailable.', 404);
      if (step === 'list') {
        const cursor = c.req.query('cursor') || '';
        check(!cursor || /^[a-f0-9]{32}$/.test(cursor));
        const connections = (
          await db
            .prepare(
              `SELECT c.id,c.provider,c.label,c.state,c.version,c.issue_type,EXISTS(SELECT 1 FROM delivery_legacy l WHERE l.project=c.project AND (l.provider IS NULL OR l.provider=c.provider) AND (l.site IS NULL OR l.site=c.external_site) AND (l.destination IS NULL OR l.destination=c.destination_id)) legacy_block,EXISTS(SELECT 1 FROM delivery_authorized a WHERE a.id=c.id) autosync,k.webhook_scope,h.expires hook_expires,CASE WHEN h.state='active' AND h.expires<=unixepoch() THEN 'expired' WHEN h.state='registering' AND h.lease<=unixepoch() THEN 'uncertain' ELSE h.state END hook_state FROM delivery_connections c LEFT JOIN delivery_credentials k ON k.connection_id=c.id LEFT JOIN delivery_hooks h ON h.connection_id=c.id WHERE c.project=? ORDER BY c.id LIMIT 20`,
            )
            .bind(project)
            .all()
        ).results;
        const links = (
          await db
            .prepare(
              `SELECT l.id,l.connection_id,l.requirement_id,l.operation_id,l.external_key,l.external_url,l.external_status,l.verified,l.approved_hash,j.due,
 CASE WHEN j.state='sending' AND j.lease<=unixepoch() THEN CASE WHEN l.external_id IS NULL THEN 'uncertain' ELSE 'failed' END ELSE j.state END job
 FROM delivery_links l JOIN delivery_jobs j USING(operation_id) WHERE l.project=? AND l.id>? ORDER BY l.id LIMIT 6`,
            )
            .bind(project, cursor)
            .all<any>()
        ).results;
        const next = links.length > 5 ? links[4].id : null;
        const visible = links.slice(0, 5);
        for (const l of visible) {
          try {
            l.drift =
              (await basis(e, project, l.requirement_id, l.operation_id)).task.approvedHash !==
              l.approved_hash;
          } catch {
            l.drift = true;
          }
        }
        const events = (
          await db
            .prepare(
              'SELECT v.action,v.operation_id,v.previous,v.status,v.at,v.actor FROM delivery_events v JOIN delivery_connections d ON d.id=v.connection_id WHERE d.project=? ORDER BY v.at DESC,v.rowid DESC LIMIT 30',
            )
            .bind(project)
            .all()
        ).results;
        const restored=(await db.prepare(`SELECT r.operation_id,r.requirement_id,r.provider,r.destination_id,r.external_key,r.state,c.id connection_id
        FROM delivery_restore_intents r LEFT JOIN delivery_connections c ON c.project=r.project AND r.provider=c.provider AND r.external_site=c.external_site AND r.destination_id=c.destination_id
        WHERE r.project=? AND r.state<>'verified' ORDER BY r.state DESC,r.id LIMIT 500`).bind(project).all()).results
        const manage = permission(project, a, 'manage');
        return c.json({
          connections,restored,scheduler:e.DELIVERY_AUTOSYNC_ENABLED==='1',jiraHooks:!!jiraProfile(),
          links: visible,
          next,
          events,
          permissions: {
            manage: !!(await db
              .prepare(manage.sql)
              .bind(...manage.values)
              .first()),
            publish: CAPS['integration.publish'].has(c.get('role')),
            sync: CAPS['integration.sync'].has(c.get('role')),
          },
          providers: { github: configured(e, 'github'), jira: configured(e, 'jira') },
          scopes: { github: 'Metadata read, Issues write', jira: jiraScopes.join(', ') + ', offline_access' },
        });
      }
      const b = await jsonObject<Record<string, any>>(c.req);
      if (['attach','automation','start', 'select', 'disconnect', 'publish', 'retry','hook'].includes(step)) {
        check(
          typeof b.password === 'string' && b.password.length >= 12 && b.password.length <= 128,
          'Re-enter your password.',
        );
        check(await limit(db, 'delivery:' + a.userId, 12, 900), 'Too many confirmations.', 429);
        const hash = await db
          .prepare('SELECT password_hash FROM users WHERE id=?')
          .bind(a.userId)
          .first<string>('password_hash');
        check(hash && (await verifyPassword(b.password, hash)).valid, 'Password confirmation failed.', 403);
      }
      if (['start', 'finish', 'destinations', 'select'].includes(step))
        return c.json(await oauth(e, a, project, org, b, step, send));
      check(typeof b.connection === 'string' && Number.isSafeInteger(b.version));
      const d = await db
        .prepare('SELECT * FROM delivery_connections WHERE project=? AND id=?')
        .bind(project, b.connection)
        .first<Connection>();
      check(d, 'Destination unavailable.', 404);
      check(d.version === b.version, 'Connection changed.', 409);
      if (step === 'disconnect') {
        await atomicMutation(
          db,
          g.sql,
          g.values,
          [
            db
              .prepare(
                "UPDATE delivery_connections SET state='disconnected',version=version+1,updated=unixepoch() WHERE id=?",
              )
              .bind(d.id),
            db.prepare('DELETE FROM delivery_credentials WHERE connection_id=?').bind(d.id),
            db
              .prepare(
                "UPDATE delivery_jobs SET session=NULL,state=CASE WHEN state='sending' AND kind<>'sync' THEN 'uncertain' WHEN state IN ('queued','retryable','sending') THEN 'cancelled' ELSE state END WHERE operation_id IN (SELECT operation_id FROM delivery_links WHERE connection_id=?)",
              )
              .bind(d.id),
            ...history(e, d, a.userId, 'integration.disconnected'),
          ],
          [version(d)],
        );
        return c.json({ disconnected: true });
      }
      check(d.state === 'active', 'Reconnect first.', 409);
      check(configured(e, d.provider), 'Provider disabled.', 503);
      if(step==='automation')return c.json(await grantSync(e,d,a,b.enabled))
      if(step==='hook')return c.json(await manageHook(e,d,a.userId,g,b.action,send))
      if (step === 'preview' || step === 'publish') {
        check(typeof b.requirement === 'string');
        if (step === 'preview') {
          const clear=reservationClear(d,b.requirement)
          check(await db.prepare(clear.sql).bind(...clear.values).first(),'Restored delivery history requires verification. Publication blocked.',409)
          const x = await basis(e, project, b.requirement, uid());
          for (const guard of x.guards)
            check(
              await db
                .prepare(guard.sql)
                .bind(...guard.values)
                .first(),
              'Review approval first.',
              409,
            );
          const expires = nowUnix() + 600;
          return c.json({
            proof: await previewProof(e, d, a, x.task, x.rev, expires),
            expires,
            operation: x.task.operationId,
            hash: x.task.approvedHash,
            revision: x.rev,
            payload: payload(d, x.task),
          });
        }
        await publish(e, d, a, b);
      }
      check(typeof b.operation === 'string' && /^[a-f0-9]{32}$/.test(b.operation));
      if(step==='attach')return c.json(await attachRestored(e,d,a,b.operation,send))
      if (step === 'review') {
        const l = await db
          .prepare('SELECT * FROM delivery_links WHERE connection_id=? AND operation_id=?')
          .bind(d.id, b.operation)
          .first();
        check(l, 'Link unavailable.', 404);
        await atomicMutation(db, g.sql, g.values, history(e, d, a.userId, 'integration.review', l), [
          version(d),
        ]);
        return c.json({ reviewed: true });
      }
      if(step==='sync')return c.json(await syncOnly(e,d,a,b.operation,send))
      return c.json(
        await processJob(
          e,
          d,
          a,
          b.operation,
          step === 'reconcile' ? 'reconcile' : 'create',
          send,
        ),
      );
    });
  }
  app.get('/api/integrations/callback/github', () => callback('github'));
  app.get('/api/integrations/callback/jira', () => callback('jira'));
  app.post('/api/integrations/webhooks/github', (c) =>
    protect(async () => c.json(await githubWebhook(c.env, c.req.raw))),
  );
  app.post('/api/integrations/webhooks/jira', (c) =>
    protect(async()=>c.json(await receiveJira(c.env,c.req.raw))),
  );
  app.get('/api/v1/projects/:token/integrations', (c) => route(c, 'list'));
  app.post('/api/v1/projects/:token/integrations/attach',c=>route(c,'attach'))
  app.post('/api/v1/projects/:token/integrations/automation',c=>route(c,'automation'))
  app.post('/api/v1/projects/:token/integrations/hook',c=>route(c,'hook'))
  app.post('/api/v1/projects/:token/integrations/start', (c) => route(c, 'start'));
  app.post('/api/v1/projects/:token/integrations/finish', (c) => route(c, 'finish'));
  app.post('/api/v1/projects/:token/integrations/destinations', (c) => route(c, 'destinations'));
  app.post('/api/v1/projects/:token/integrations/select', (c) => route(c, 'select'));
  app.post('/api/v1/projects/:token/integrations/disconnect', (c) => route(c, 'disconnect'));
  app.post('/api/v1/projects/:token/integrations/preview', (c) => route(c, 'preview'));
  app.post('/api/v1/projects/:token/integrations/publish', (c) => route(c, 'publish'));
  app.post('/api/v1/projects/:token/integrations/sync', (c) => route(c, 'sync'));
  app.post('/api/v1/projects/:token/integrations/retry', (c) => route(c, 'retry'));
  app.post('/api/v1/projects/:token/integrations/reconcile', (c) => route(c, 'reconcile'));
  app.post('/api/v1/projects/:token/integrations/review', (c) => route(c, 'review'));
}
