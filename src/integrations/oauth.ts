import { Env } from '../types';
import { api, check, configured, Connection, Provider, Transport } from './contracts';
import { seal, unseal, b64url } from './credentials';
import { Github } from './github';
import { Jira, grant, jiraScopes } from './jira';
import { atomicMutation } from '../mutations';
import { Actor, permission, history, version } from './service';
import { randomToken, uid, sha256Hex } from '../crypto';
export function callback(p: Provider) {
  // Cross-site redirects do not receive Strict cookies. Relay only to the initiating
  // same-origin tab, which submits the code under the normal CSRF and session checks.
  const nonce = uid();
  return new Response(
    `<!doctype html><meta name="referrer" content="no-referrer"><title>BriefReady</title><p>Return to BriefReady to select a destination.</p><script nonce="${nonce}">const params=new URL(location.href).searchParams; history.replaceState(null,"",location.pathname);const channel=new BroadcastChannel("delivery-"+params.get("state"));channel.postMessage({provider:"${p}",code:params.get("code"),state:params.get("state")});channel.close()</script>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy':
          "default-src 'none'; script-src 'nonce-" + nonce + "'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
export async function oauth(
  e: Env,
  a: Actor,
  project: string,
  organization_id: string,
  b: any,
  step: string,
  send: Transport,
) {
  const p: Provider = b.provider;
  check(p === 'github' || p === 'jira');
  check(configured(e, p), 'Provider disabled. Ask the operator to configure it.', 503);
  const github = p === 'github',
    redirect_uri = e.DELIVERY_ORIGIN + '/api/integrations/callback/' + p;
  const db = e.DB,
    manage = permission(project, a, 'manage');
  const state = step === 'start' ? randomToken() : b.state;
  check(typeof state === 'string' && /^[a-f0-9]{72}$/.test(state));
  const id = await sha256Hex(state),
    scope = { id, project, provider: p, organization_id };
  if (step === 'start') {
    const verifier = github?randomToken():{hooks:b.webhooks===true};
    const query = new URLSearchParams({
      client_id: github ? e.GH_CLIENT_ID! : e.JIRA_CLIENT_ID!,
      redirect_uri,
      state,
      response_type: 'code',
    });
    if (github) {
      query.set('code_challenge_method', 'S256');
      query.set(
        'code_challenge',
        b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(verifier))))),
      );
    } else {
      query.set('audience', 'api.atlassian.com');
      query.set('scope', [...jiraScopes,...(b.webhooks===true?['manage:jira-webhook']:[]), 'offline_access'].join(' '));
      query.set('prompt', 'consent');
    }
    await atomicMutation(db, manage.sql, manage.values, [
      db.prepare(
        'DELETE FROM delivery_oauth WHERE digest IN (SELECT digest FROM delivery_oauth WHERE expires<=unixepoch() LIMIT 50)',
      ),
      db
        .prepare('INSERT INTO delivery_oauth VALUES(?,?,?,?,?,unixepoch()+600,0,?)')
        .bind(id, project, a.userId, a.sessionDigest, p, await seal(e, scope, 'verifier', verifier)),
    ]);
    return {
      url:
        (github ? 'https://github.com/login/oauth/authorize?' : 'https://auth.atlassian.com/authorize?') +
        query,
      state,
    };
  }
  const guard = {
    sql: 'SELECT 1 FROM delivery_oauth WHERE digest=? AND project=? AND actor=? AND session=? AND provider=? AND consumed=? AND expires>unixepoch()',
    values: [id, project, a.userId, a.sessionDigest, p, step === 'finish' ? 0 : 1],
  };
  const row = await db
    .prepare(guard.sql.replace('SELECT 1', 'SELECT sealed'))
    .bind(...guard.values)
    .first<any>();
  check(row?.sealed, 'Authorization expired or unavailable.', 409);
  if (step === 'finish') {
    check(typeof b.code === 'string' && b.code.length > 0 && b.code.length <= 2048);
    const verifier = await unseal(e, scope, 'verifier', row.sealed);
    await atomicMutation(
      db,
      manage.sql,
      manage.values,
      [db.prepare('UPDATE delivery_oauth SET consumed=1,sealed=NULL WHERE digest=?').bind(id)],
      [guard],
    );
    const grantData = github
      ? {
          token: (
            await api(send, 'https://github.com/login/oauth/access_token', undefined, {
              code: b.code,
              redirect_uri,
              client_id: e.GH_CLIENT_ID,
              client_secret: e.GH_CLIENT_SECRET,
              code_verifier: verifier,
            })
          ).access_token,
        }
      : await grant(e, send, { grant_type: 'authorization_code', code: b.code, redirect_uri });
    check(grantData.token, 'Authorization declined.', 403);
    guard.values[5] = 1;
    await atomicMutation(
      db,
      manage.sql,
      manage.values,
      [
        db
          .prepare('UPDATE delivery_oauth SET sealed=? WHERE digest=?')
          .bind(await seal(e, scope, 'selection', {...grantData,hooks:!github&&verifier.hooks===true}), id),
      ],
      [guard],
    );
    return { authorized: true };
  }
  const credentials = await unseal(e, scope, 'selection', row.sealed);
  const page = await (
    github ? new Github(e, send, credentials.token) : new Jira(send, credentials.token,undefined,credentials.hooks)
  ).listDestinations();
  const items = await Promise.all(
    page.items.map(async (d) => ({
      choice: await sha256Hex(JSON.stringify(d)),
      label: d.label,
      installation: d.installation,
      issueType: d.issue_type,
    })),
  );
  if (step === 'destinations') {
    check(
      await db
        .prepare(manage.sql)
        .bind(...manage.values)
        .first(),
      'Access changed.',
      403,
    );
    return { items, truncated: page.truncated };
  }
  const d = page.items[items.findIndex((x) => x.choice === b.choice)];
  check(d, 'Destination unavailable.', 404);
  const old = await db
    .prepare('SELECT * FROM delivery_connections WHERE provider=? AND external_site=? AND destination_id=?')
    .bind(p, d.external_site, d.destination_id)
    .first<Connection>();
  check(
    !old || (old.project === project && old.state !== 'active' && old.issue_type === d.issue_type),
    'Destination unavailable.',
    409,
  );
  const c: Connection = {
    ...d,
    id: old?.id ?? uid(),
    version: (old?.version ?? 0) + 1,
    project,
    provider: p,
    organization_id,
    state: 'active',
  };
  if (github) await new Github(e, send, undefined, d).session();
  else await new Jira(send, credentials.token, d).fields();
  await atomicMutation(
    db,
    manage.sql,
    manage.values,
    [
      db.prepare('DELETE FROM delivery_oauth WHERE digest=?').bind(id),
      old
        ? db
            .prepare(
              "UPDATE delivery_connections SET state='active',installation=?,label=?,version=version+1,updated=unixepoch(),created_by=? WHERE id=?",
            )
            .bind(d.installation, d.label, a.userId, c.id)
        : db
            .prepare(
              "INSERT INTO delivery_connections(id,project,organization_id,provider,external_site,destination_id,installation,label,site_url,issue_type,state,created_by,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,'active',?,unixepoch(),unixepoch())",
            )
            .bind(
              c.id,
              project,
              organization_id,
              p,
              d.external_site,
              d.destination_id,
              d.installation,
              d.label,
              d.site_url,
              d.issue_type,
              a.userId,
            ),
      ...(!github
        ? [
            db
              .prepare(
                'INSERT OR REPLACE INTO delivery_credentials(connection_id,sealed,expires,webhook_scope) VALUES(?,?,?,?)',
              )
              .bind(c.id, await seal(e, c, 'jira', credentials), credentials.expires,Number(!!credentials.hooks)),
          ]
        : []),
      ...history(e, c, a.userId, 'integration.connected'),
    ],
    [
      guard,
      ...(old ? [version(old)] : []),
      {
        sql: 'SELECT 1 WHERE (SELECT count(*) FROM delivery_connections WHERE project=? AND id<>?)<20',
        values: [project, c.id],
      },
      {
        sql: "SELECT 1 WHERE ?='jira' OR (SELECT count(*) FROM delivery_connections WHERE provider='github' AND installation=? AND state='active' AND id<>?)<10",
        values: [p, d.installation, c.id],
      },
    ],
  );
  return { id: c.id };
}
