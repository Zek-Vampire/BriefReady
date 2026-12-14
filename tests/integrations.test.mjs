import {jiraFixture,notifications} from './notification-fixture.mjs';import {resolve} from 'node:path';
import { browserSource, journey } from './integrations-browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
const site = crypto.randomUUID();
const secret = 'local-fixture-only';
const bindings = {
  BRIEFREADY_CSRF_SECRET: randomBytes(32).toString('hex'),
  DELIVERY_KEY: randomBytes(32).toString('hex'),
  DELIVERY_KEY_ID: '1',
  DELIVERY_ORIGIN: 'https://local.example',
  GH_CLIENT_ID: 'fixture',
  GH_CLIENT_SECRET: secret,
  GH_WEBHOOK_SECRET: secret,
  GH_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }),
  JIRA_CLIENT_ID: 'jira',
  JIRA_CLIENT_SECRET: secret,
};
test('Delivery Worker with local provider transports', { timeout: 90000 }, async (t) => {
  const dir = mkdtempSync('/tmp/briefready-audit-local-d1-delivery-');
  const ui = await browserSource();
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import app from './src/index';import {enable} from './tests/jira-profile'
 import {measuredDatabase} from './tests/phase7-metrics.mjs'
 export default {async fetch(r,e,ctx){if(new URL(r.url).pathname==='/enable-fixture'){enable();return new Response('ok')}if(new URL(r.url).pathname==='/fixture')return new Response('<main></main><script src="/ui.js"></script>',{headers:{'Content-Type':'text/html'}})
 if(new URL(r.url).pathname==='/ui.js')return new Response(${JSON.stringify(ui)},{headers:{'Content-Type':'application/javascript'}})
 const m={calls:0,statements:0};
 if(new URL(r.url).pathname==='/fixture-tick'){
 const started=Date.now(),t=new URL(r.url).searchParams;
 await app.scheduled({scheduledTime:Number(t.get('time'))},{...e,DB:measuredDatabase(e.DB,m),DELIVERY_AUTOSYNC_ENABLED:t.get('enabled')})
 return Response.json({...m,elapsed:Date.now()-started})
 }
 const response=await app.fetch(r,{...e,DB:measuredDatabase(e.DB,m)},ctx);const out=new Response(response.body,response);out.headers.set('x-db',JSON.stringify(m));return out}}`,
    },
    plugins:[{name:'signed-profile',setup(build){build.onResolve({filter:/jira-profile$/},()=>({path:resolve('tests/jira-profile.ts')}))}}],
    bundle: true,
    format: 'esm',
    external: ['node:crypto'],
    write: false,
  });
  let creates = 0,
    issue,
    mode = '',
    refreshes = 0,
    closed = false,
    repo = 'org/repo',
    jiraIssue;
  let barrier;
  async function hold(stage) {
    if (mode !== stage) return;
    barrier.reached();
    await barrier.wait;
  }
  function block(stage) {
    mode = stage;
    let reached, release;
    const started = new Promise((resolve) => {
      reached = resolve;
    });
    const wait = new Promise((resolve) => {
      release = resolve;
    });
    barrier = { reached, wait };
    return {
      started,
      release: () => {
        mode = '';
        release();
      },
    };
  }
  const fixture=jiraFixture()
  const remote = async (r) => {
    if(new URL(r.url).pathname.includes('/webhook'))return fixture.respond(r,mode,hold)
    const u = new URL(r.url),
      path = u.pathname,
      body = r.method === 'POST' ? await r.json() : null;
    const json = Response.json.bind(Response);
    if (path === '/login/oauth/access_token') return json({ access_token: 'private-token' });
    if (path === '/user/installations')
      return json({ installations: [{ id: 17, permissions: { issues: 'write' } }] });
    const repository = {
      id: mode === 'browser' ? 53 : 52,
      full_name: repo,
      has_issues: true,
      permissions: { admin: true },
    };
    if (path === '/user/installations/17/repositories') return json({ repositories: [repository] });
    if (path === '/app/installations/17/access_tokens') {
      assert.deepEqual(body, {
        repository_ids: [mode === 'browser' ? 53 : 52],
        permissions: { issues: 'write' },
      });
      return json({
        token: 'private-installation',
        expires_at: new Date(Date.now() + 3600000),
        permissions: { issues: 'write' },
      });
    }
    if (path.startsWith('/repositories/')) {
      await hold('before');
      return json(repository);
    }
    if (path.endsWith('/issues') && body) {
      creates++;
      await hold('during');
      if (mode === 'rate')
        return new Response('private-error', { status: 429, headers: { 'retry-after': '60' } });
      issue = {
        id: 300 + creates,
        number: creates,
        state: 'open',
        body: body.body,
        updated_at: new Date(),
        repository_url: 'https://api.github.com/repos/' + repo,
        performed_via_github_app: { client_id: 'fixture' },
      };
      if (mode === 'lost' || mode === 'browser') return new Response('lost', { status: 502 });
      return json(issue);
    }
    if (path.endsWith('/issues')) return json(issue ? [issue] : []);
    if (path.includes('/issues/')&&mode==='syncRate')return new Response('',{status:429,headers:{'Retry-After':'60'}})
    if (path.includes('/issues/')) await hold('lease');
    if (path.includes('/issues/'))
      return mode === 'missing'
        ? new Response('', { status: 404 })
        : json({
            ...issue,
            state: closed ? 'closed' : 'open',
            repository_url: 'https://api.github.com/repos/' + repo,
            updated_at: new Date(),
          });
    if (path === '/oauth/token') {
      if (body.refresh_token) {
        refreshes++;
        await hold('rotate');
        if (mode === 'revoked') return new Response('', { status: 401 });
      }
      return json({
        access_token: 'private-token',
        refresh_token: 'private-refresh-' + refreshes,
        expires_in: 3600,
      });
    }
    if (path.endsWith('/accessible-resources'))
      return json([
        {
          id: site,
          scopes: mode === 'scope' ? [] : ['read:jira-work', 'write:jira-work', 'read:jira-user','manage:jira-webhook'],
          url: 'https://fixture.atlassian.net',
        },
      ]);
    if (path.endsWith('/project/search')) return json({ values: [{ id: '42', key: 'TEST' }], isLast: true });
    if (path.endsWith('/issuetypes')) return json({ issueTypes: [{ id: '2', name: 'Story' }] });
    if (path.endsWith('/issuetypes/2'))
      return json({
        total: 2,
        fields: [{ fieldId: 'description' }, { fieldId: 'customfield', required: mode === 'required' }],
      });
    if (path.endsWith('/issue')) {
      jiraIssue = body;
      return json({ id: '99', key: 'TEST-1' });
    }
    if (path.endsWith('/issue/99'))
      return json({
        id: '99',
        key: 'TEST-2',
        fields: {
          project: { id: '42' },
          status: { statusCategory: { key: mode==='jiraDone'?'done':'indeterminate' } },
          updated: new Date(),
        },
      });
    throw Error('Unexpected fixture request ' + path);
  };
  let requests=0,bytes=0
  const ticks=[]
  const tick=async(enabled=true,time=300000)=>{
   const count=requests,size=bytes
   const result=await (await mf.dispatchFetch(origin+'/fixture-tick?time='+time+'&enabled='+Number(enabled))).json()
   const metric={...result,requests:requests-count,bytes:bytes-size}
   ticks.push(metric)
   return metric
  }
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({
      modules: true,
      compatibilityFlags: ['nodejs_compat'],
      script: bundle.outputFiles[0].text,
      compatibilityDate: '2026-12-12',
      d1Databases: ['DB'],
      bindings,
      outboundService:async r=>{requests++;const res=await remote(r);bytes+=(await res.clone().arrayBuffer()).byteLength;return res},
    }),
    resourcePersistencePath: dir,
  });
  t.after(async () => {
    await mf.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  const db = await mf.getD1Database('DB');
  const sql = JSON.parse(
    execFileSync('python3', [
      '-c',
      `import sqlite3,json,pathlib
out=[]
for path in sorted(pathlib.Path('migrations').glob('*.sql')):
 s=''
 for ch in path.read_text():
  s+=ch
  if ch==';' and sqlite3.complete_statement(s):
   out.append([path.name[:4],s.strip()])
   s=''
print(json.dumps(out))`,
    ]),
  );
  for (const [v, s] of sql) if (v < '0017') await db.prepare(s).run();
  const origin = 'http://127.0.0.1',
    headers = { Origin: origin, 'Content-Type': 'application/json' },
    password = 'Local-Only-Password!';
  const samples = [];
  const startCpu = process.cpuUsage();
  async function call(path, b, status = 200) {
    const res = await mf.dispatchFetch(origin + path, {
      headers,
      method: b ? 'POST' : 'GET',
      body: JSON.stringify(b),
    });
    const data = await res.json();
    if (res.headers.has('set-cookie')) headers.Cookie = res.headers.get('set-cookie').split(';')[0];
    if (status) assert.equal(res.status, status, path + ' ' + JSON.stringify(data).slice(0, 160));
    assert.doesNotMatch(
      JSON.stringify(data),
      /private-token|private-refresh|private-error|private-installation/,
    );
    samples.push(JSON.parse(res.headers.get('x-db')));
    return status ? data : res.status;
  }
  await call('/api/v1/account/signup', { handle: 'integrationtest', password }, 201);
  headers['X-CSRF-Token'] = (await call('/api/v1/account/csrf')).token;
  const p = await call('/api/projects', {
    name: 'Fixture',
    source: 'Build a landing page with mobile design and hosting.',
  });
  const root = '/api/v1/projects/' + p.token + '/integrations';
  const run = (s, ...v) =>
    db
      .prepare(s)
      .bind(...v)
      .run();
  const get = (s, ...v) =>
    db
      .prepare(s)
      .bind(...v)
      .first();
  for (const [v, s] of sql) if (v >= '0017') await db.prepare(s).run();
  assert.equal(await get('PRAGMA foreign_key_check'), null);
  const requirement = p.rows[0].id;
  const post = (path, b, status) => call(root + '/' + path, b, status);
  const connect = async (provider) => {
    const x = await post('start', { provider, password,webhooks:provider==='jira' });
    assert.equal(new URL(x.url).searchParams.get('state'), x.state);
    if(provider==='jira')assert.match(new URL(x.url).searchParams.get('scope'),/manage:jira-webhook/)
    const auth = { provider, state: x.state, code: 'fixture' };
    await post('finish', { ...auth, state: '1'.repeat(72) }, 409);
    await post('finish', auth);
    await post('finish', auth, 409);
    if (provider === 'jira') {
      mode = 'scope';
      assert.equal((await post('destinations', auth)).items.length, 0);
      mode = '';
    }
    const page = await post('destinations', auth);
    assert.equal(page.items.length, 1);
    const b = { ...auth, password, choice: page.items[0].choice };
    await post('select', { ...b, choice: 'wrong' }, 404);
    if (provider === 'jira') {
      mode = 'required';
      await post('select', b, 422);
      mode = '';
    }
    return { connection: (await post('select', b)).id, version: 1, requirement };
  };
  await t.test('expired and session-mismatched state, missing webhook identity, Jira closed', async () => {
    const auth = await post('start', { provider: 'github', password });
    const b = { provider: 'github', state: auth.state, code: 'fixture' };
    await run("UPDATE delivery_oauth SET session='other'");
    await post('finish', b, 409);
    await run('UPDATE delivery_oauth SET session=(SELECT digest FROM sessions LIMIT 1),expires=0');
    await post('finish', b, 409);
    for (const [provider, status] of [
      ['github', 401],
      ['jira', 503],
    ]) {
      const res = await mf.dispatchFetch(origin + '/api/integrations/webhooks/' + provider, {
        method: 'POST',
        body: '{}',
      });
      assert.equal(res.status, status);
    }
    assert.equal(await get('SELECT * FROM delivery_receipts'), null);
  });
  const gh = await connect('github');
  await t.test('roles, inactive approval, stale basis and duplicate intent', async () => {
    for (const role of ['Viewer', 'Reviewer', 'Editor', 'Owner']) {
      await run('UPDATE members SET role=?', role);
      const info = await call(root);
      assert.equal(info.permissions.sync, ['Owner', 'Editor'].includes(role));
      assert.equal(info.permissions.manage, role === 'Owner');
      assert.equal(info.permissions.publish, role === 'Owner');
      if (role !== 'Owner') await post('preview', gh, 403);
    }
    await post('preview', gh, 409);
    await run(
      "UPDATE entities SET body=json_set(body,'$.lifecycle','Confirmed','$.answer','Approved answer','$.phase','Current','$.intent','Requested','$.parent','') WHERE kind='rows'",
    );
    for (const field of ['mergedInto', 'refinement_revision']) {
      await run("UPDATE entities SET body=json_set(body,?,'pending') WHERE kind='rows'", '$.' + field);
      await post('preview', gh, 409);
      await run("UPDATE entities SET body=json_remove(body,?) WHERE kind='rows'", '$.' + field);
    }
    const preview = await post('preview', gh);
    const b = { ...gh, ...preview, password, confirm: true };
    await post('publish', { ...b, proof: 'tampered' }, 409);
    await run(
      "INSERT INTO entities VALUES(?,'records','criterion',?)",
      p.token,
      JSON.stringify({
        id: 'criterion',
        related: requirement,
        kind: 'Criterion',
        state: 'Confirmed',
        title: 'Reviewed criterion',
      }),
    );
    await post('publish', b, 409);
    Object.assign(b, await post('preview', gh));
    assert.match(b.payload.body, /Reviewed criterion/);
    await run('UPDATE projects SET revision=revision+1');
    await post('publish', b, 409);
    Object.assign(b, await post('preview', gh));
    const statuses = await Promise.all([post('publish', b, 0), post('publish', b, 0)]);
    assert.deepEqual(statuses.sort(), [200, 409]);
    assert.equal(creates, 1);
    assert.equal((await call(root)).links[0].external_status, 'open');
    gh.operation = b.operation;
  });
  await t.test(
    'raw GitHub signature, dedupe, conflicting delivery, status-only sync and rename',
    async () => {
      const before = await get('SELECT body FROM entities WHERE id=?', requirement);
      const hook = async (b, signed = true, eventType='issues', delivery='delivery-1') => {
        const body = JSON.stringify(b);
        const h = {
          'X-GitHub-Delivery': delivery,
          'X-GitHub-Event': eventType,
          'X-Hub-Signature-256':
            'sha256=' +
            createHmac('sha256', secret)
              .update(body + (signed ? '' : ' '))
              .digest('hex'),
        };
        return (
          await mf.dispatchFetch(origin + '/api/integrations/webhooks/github', {
            method: 'POST',
            headers: h,
            body,
          })
        ).status;
      };
      const event = {
        action: 'closed',
        repository: { id: 52 },
        installation: { id: 17 },
        issue: { id: 301, number: 1 },
      };
      assert.equal(await hook(event, false), 401);
      assert.equal(await hook({ ...event, large: 'x'.repeat(262144) }), 413);
      assert.equal(await hook({ ...event, installation: { id: 18 } }), 200);
      for(const type of ['ping','other'])assert.equal(await hook({},true,type),200)
      assert.equal(await hook({},false,'ping'),401)
      assert.equal(await hook({}),422)
      assert.equal(await hook({...event,issue:{id:900,number:9}}),200)
      assert.equal(await hook({...event,action:'assigned'}),200)
      assert.equal(await hook({...event,action:'added'},true,'installation_repositories'),200)
      assert.equal((await get('SELECT count(*) n FROM delivery_receipts')).n,0)
      await run("CREATE TRIGGER fail_hook BEFORE INSERT ON delivery_events WHEN NEW.action='integration.webhook' BEGIN SELECT RAISE(ABORT,'fixture'); END")
      assert.equal(await hook(event),503)
      assert.equal((await get('SELECT count(*) n FROM delivery_receipts')).n,0)
      assert.equal((await call(root)).links[0].job,'linked')
      await run('DROP TRIGGER fail_hook')
      assert.deepEqual(await Promise.all([hook(event), hook(event)]), [200, 200]);
      assert.equal(await hook(event), 200);
      assert.equal(await hook({ ...event, action: 'edited' }), 409);
      assert.equal((await get('SELECT count(*) n FROM delivery_receipts')).n, 1);
      assert.equal((await call(root)).links[0].job, 'queued');
      for(const id of ['a','b','c'])await run(`INSERT INTO delivery_connections(id,project,organization_id,provider,external_site,destination_id,installation,label,site_url,issue_type,state,created_by,created,updated) SELECT ?,project,organization_id,provider,external_site,?,'27',label,site_url,issue_type,state,created_by,created,updated FROM delivery_connections WHERE id=?`,id,String(id.charCodeAt(0)),gh.connection)
      await run("CREATE TRIGGER fail_pause BEFORE UPDATE ON delivery_connections WHEN NEW.id='b' BEGIN SELECT RAISE(ABORT,'fixture'); END")
      const suspend=()=>hook({installation:{id:27},action:'suspend'},true,'installation','suspend')
      assert.equal(await hook({installation:{id:27},action:'removed',repositories_removed:[{id:99}]},true,'installation_repositories','remove'),200)
      assert.equal(await suspend(),503)
      assert.equal((await get("SELECT count(*) n FROM delivery_connections WHERE state='paused'")).n,2)
      await run('DROP TRIGGER fail_pause')
      assert.equal(await suspend(),200)
      assert.equal((await get("SELECT count(*) n FROM delivery_connections WHERE state='paused'")).n,3)
      closed = true;
      repo = 'org/renamed';
      await run('UPDATE delivery_jobs SET due=0');
      const auto=enabled=>post('automation',{...gh,enabled,password})
      await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
      await auto(true)
      assert.equal((await tick(false)).calls,0)
      const scheduled=await Promise.all([tick(),tick()])
      assert.equal(Math.max(...scheduled.map(x=>x.requests)),3)
      const state=()=>get('SELECT * FROM delivery_jobs WHERE operation_id=?',gh.operation)
      assert.equal((await state()).state,'linked')
      assert.equal((await get("SELECT actor FROM delivery_events WHERE action='integration.sync'")).actor,null)
      assert.equal((await get('SELECT external_status FROM delivery_links WHERE operation_id=?',gh.operation)).external_status,'done')
      assert.equal((await tick()).requests,0)
      const queue=()=>run("UPDATE delivery_jobs SET state='queued',due=0 WHERE operation_id=?",gh.operation)
      await queue()
      const reading=block('lease'),flight=tick()
      await reading.started
      await post('sync',gh,409)
      assert.equal(await hook({...event,action:'edited'},true,'issues','second'),200)
      reading.release()
      await flight
      assert.equal((await state()).state,'queued')
      await queue()
      await run("UPDATE organizations SET archived_at='2026-01-01' WHERE id=?",p.organization_id)
      assert.equal((await tick()).requests,0)
      await run("UPDATE organizations SET archived_at=NULL WHERE id=?",p.organization_id)
      assert.equal((await tick()).requests,0)
      for(const [change,restore] of [
        ["UPDATE members SET role='Viewer'","UPDATE members SET role='Owner'"],
        ["UPDATE users SET security_version=security_version+1","UPDATE users SET security_version=security_version-1"]]){
        await auto(true)
        await queue()
        const pending=block('lease'),task=tick()
        await pending.started
        await run(change)
        pending.release()
        await task
        assert.equal((await state()).state,'sending')
        await run(restore)
        assert.equal((await tick()).requests,0)
      }
      await auto(true)
      await run("UPDATE delivery_jobs SET lease=0,attempt=0")
      assert.equal((await tick()).requests,3)
      await queue()
      mode='syncRate'
      for(let n=1;n<=3;n++){
        await run('UPDATE delivery_jobs SET due=0')
        await tick()
        assert.equal((await state()).state,n===3?'failed':'retryable')
        assert.ok((await state()).due>=Math.floor(Date.now()/1000)+58)
      }
      mode=''
      assert.equal((await tick()).requests,0)
      await auto(false)
      assert.equal(creates,1)
      await run("UPDATE delivery_jobs SET due=0")
      const result = await post('sync', gh);
      assert.equal(result.status, 'done');
      assert.match(result.url, /renamed/);
      assert.deepEqual(before, await get('SELECT body FROM entities WHERE id=?', requirement));
    },
  );
  await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'");
  await t.test('stale lease cannot overwrite status or manufacture an external identity', async () => {
    await run('UPDATE delivery_jobs SET due=0');
    const gate = block('lease');
    const syncing = post('sync', gh, 0);
    await gate.started;
    await run('UPDATE delivery_jobs SET lease=0 WHERE operation_id=?', gh.operation);
    gate.release();
    assert.equal(await syncing, 409);
    assert.equal(
      (await get('SELECT external_status FROM delivery_links WHERE operation_id=?', gh.operation))
        .external_status,
      'done',
    );
    await post('sync', gh);
    await run('UPDATE delivery_jobs SET due=0');
    await post('sync', { ...gh, operation: '0'.repeat(32) }, 404);
    await post('sync', { ...gh, connection: '0'.repeat(32) }, 404);
  });
  await t.test('ambiguous create stays uncertain until exact reconciliation', async () => {
    const other = { ...gh, requirement: p.rows[1].id };
    const b = { ...other, ...(await post('preview', other)), password, confirm: true };
    mode = 'lost';
    await post('publish', b, 503);
    mode = '';
    await post('retry', b, 409);
    assert.equal(
      (await get('SELECT state FROM delivery_jobs WHERE operation_id=?', b.operation)).state,
      'uncertain',
    );
    await post('reconcile', b);
    assert.equal(creates, 2);
  });
  await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'");
  await t.test(
    '429 cooldown, explicit safe retry and failed local commit after provider success',
    async () => {
      for (const [index, scenario] of [
        [2, 'rate'],
        [3, 'commit'],
      ]) {
        const id = 'fixture-' + index;
        const row = { id, title: 'Requirement', answer: 'Approved', lifecycle: 'Confirmed' };
        await run("INSERT INTO entities VALUES(?,'rows',?,?)", p.token, id, JSON.stringify(row));
        const req = { ...gh, requirement: id };
        const b = { ...req, ...(await post('preview', req)), password, confirm: true };
        const count = creates;
        if (scenario === 'rate') {
          mode = 'rate';
          await post('publish', b, 429);
          mode = '';
          await post('retry', b, 429);
          assert.equal(creates, count + 1);
          await run('UPDATE delivery_jobs SET due=0');
          await post('retry', b);
          assert.equal(creates, count + 2);
        } else {
          await run(
            "CREATE TRIGGER reject_link BEFORE UPDATE OF external_id ON delivery_links BEGIN SELECT RAISE(ABORT,'fixture'); END",
          );
          await post('publish', b, 409);
          await run('DROP TRIGGER reject_link');
          assert.equal(
            (await get('SELECT state FROM delivery_jobs WHERE operation_id=?', b.operation)).state,
            'uncertain',
          );
          await post('retry', b, 409);
          await post('reconcile', b);
          assert.equal(creates, count + 1);
        }
      }
    },
  );
  await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'");
  await t.test('access loss before dispatch and before link commit', async () => {
    for (const stage of ['before', 'during']) {
      const row = { id: stage, title: 'Requirement', answer: 'Approved', lifecycle: 'Confirmed' };
      await run("INSERT INTO entities VALUES(?,'rows',?,?)", p.token, stage, JSON.stringify(row));
      const req = { ...gh, requirement: stage };
      const b = { ...req, ...(await post('preview', req)), password, confirm: true };
      const count = creates;
      const gate = block(stage);
      const sending = post('publish', b, 0);
      await gate.started;
      await run("UPDATE members SET role='Viewer'");
      gate.release();
      assert.ok([409, 503].includes(await sending));
      assert.equal(creates, count + (stage === 'before' ? 0 : 1));
      assert.equal(
        (await get('SELECT external_id FROM delivery_links WHERE operation_id=?', b.operation)).external_id,
        null,
      );
      await run("UPDATE members SET role='Owner'");
      await post('retry', b, 409);
    }
  });
  await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'");
  await mf.dispatchFetch(origin+'/enable-fixture');
  await t.test('restored destination blocks a stale publish and requires unique authenticated attachment',async()=>{
    await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
    const prior=issue,initial=creates
    const req={...gh,requirement:'historical'}
    await run("INSERT INTO entities VALUES(?,'rows','historical',?)",p.token,JSON.stringify({id:'historical',title:'Archived',answer:'New wording',lifecycle:'Confirmed'}))
    const preview=await post('preview',req)
    const operation='d'.repeat(32)
    await run("INSERT INTO delivery_restore_intents VALUES('historical',?,?,'github','github.com','52','historical',?,?,'888','123','open',1,'prior','unverified')",p.organization_id,p.token,'f'.repeat(64),operation)
    await post('preview',req,409)
    const command={...gh,operation,password}
    await post('attach',command,409)
    issue={...prior,number:123,id:888,body:'<!-- briefready-operation:'+operation+' -->'}
    const attempts=await Promise.all([post('attach',command,0),post('attach',command,0),post('publish',{...req,...preview,password,confirm:true},0)])
    assert.deepEqual(attempts.sort(),[200,409,409])
    const linked=await get('SELECT * FROM delivery_links WHERE operation_id=?',operation)
    assert.equal(linked.external_id,'888')
    assert.equal(linked.approved_hash,'f'.repeat(64))
    assert.equal(creates,initial)
    assert.equal((await get("SELECT state FROM delivery_restore_intents WHERE operation_id=?",operation)).state,'verified')
    issue=prior
  })
  const jira = await connect('jira');
  await t.test('Jira ADF, immutable ID, rotated credentials, cooldown and access loss', async () => {
    const b = { ...jira, ...(await post('preview', jira)), password, confirm: true };
    const r = await post('publish', b);
    assert.equal(r.status, 'in_progress');
    assert.equal(r.key, 'TEST-2');
    assert.deepEqual(jiraIssue, b.payload);
    const hooks=await notifications({mf,origin,site,run,get,jira,post,password,fixture,mode:v=>mode=v})
    await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
    await post('automation',{...jira,password,enabled:true})
    await run('UPDATE delivery_jobs SET due=0')
    await run('UPDATE delivery_hooks SET expires=unixepoch()+60')
    mode='jiraDone'
    await tick(true,3600000)
    assert.ok((await get("SELECT expires FROM delivery_hooks")).expires>Date.now()/1000+86400)
    await tick()
    assert.equal((await get("SELECT external_status FROM delivery_links WHERE operation_id=?",b.operation)).external_status,'done')
    mode=''
    const stored = await get('SELECT sealed FROM delivery_credentials');
    assert.doesNotMatch(stored.sealed, /private-/);
    await run('UPDATE delivery_credentials SET expires=0');
    await run('UPDATE delivery_jobs SET due=0');
    const gate = block('rotate');
    const active = post('sync', b);
    await gate.started;
    await post('sync', b, 409);
    gate.release();
    await active;
    assert.equal(refreshes, 1);
    assert.notEqual(stored.sealed, (await get('SELECT sealed FROM delivery_credentials')).sealed);
    await post('sync', b, 429);
    mode = 'missing';
    await post('sync', gh, 503);
    mode = '';
    assert.equal(
      (await get('SELECT state FROM delivery_connections WHERE provider=?', 'github')).state,
      'reauth',
    );
    await run('UPDATE delivery_jobs SET due=0');
    const latest = await get('SELECT sealed FROM delivery_credentials');
    await run("UPDATE delivery_credentials SET sealed='[]'");
    await post('sync', b, 409);
    assert.equal(refreshes, 1);
    await run('UPDATE delivery_credentials SET expires=0,sealed=?', latest.sealed);
    await run('UPDATE delivery_jobs SET due=0');
    mode = 'revoked';
    await post('sync', b, 503);
    mode = '';
    assert.equal(
      (await get('SELECT state FROM delivery_connections WHERE provider=?', 'jira')).state,
      'reauth',
    );
    await post('disconnect', { ...jira, version: 2, password });
    assert.equal(await get('SELECT * FROM delivery_credentials'), null);
    assert.doesNotMatch(
      JSON.stringify((await db.prepare('SELECT * FROM audit_events').all()).results),
      /private-|Approved answer/,
    );
    assert.equal(await get('PRAGMA foreign_key_check'), null);
  });
  await t.test('a cancelled read resumes only through one explicit read after reconnect', async () => {
    await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
    const old = await get("SELECT id,version FROM delivery_connections WHERE provider='jira'")
    const link = await get(
      "SELECT operation_id,external_key FROM delivery_links WHERE connection_id=? AND state='linked' AND external_id IS NOT NULL",
      old.id,
    )
    await run("UPDATE delivery_connections SET state='active' WHERE id=?", old.id)
    await run("UPDATE delivery_jobs SET state='queued',due=0 WHERE operation_id=?", link.operation_id)
    await post('disconnect', { ...jira, connection: old.id, version: old.version, password })
    assert.equal(
      (await get('SELECT state FROM delivery_jobs WHERE operation_id=?', link.operation_id)).state,
      'cancelled',
    )
    // The scheduler never revives cancelled work, even when it is due.
    assert.equal((await tick()).requests, 0)
    const created = creates
    await connect('jira')
    const version = (await get('SELECT version FROM delivery_connections WHERE id=?', old.id)).version
    const command = { connection: old.id, version, operation: link.operation_id, password }
    const read = await post('sync', command)
    assert.equal(read.key, link.external_key)
    const job = await get('SELECT state,kind FROM delivery_jobs WHERE operation_id=?', link.operation_id)
    assert.equal(job.state, 'linked')
    assert.equal(job.kind, 'sync')
    assert.equal(creates, created)
    assert.equal(
      (await get('SELECT count(*) n FROM delivery_links WHERE operation_id=?', link.operation_id)).n,
      1,
    )
    await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
  });
  await t.test('export contains historical mappings without runtime secrets', async () => {
    const path = '/api/v1/organizations/' + p.organization_id + '/backups';
    const job = await call(path, { password }, 201);
    let cursor = job.cursor,
      archive = '';
    for (let i = 0; i < 50 && cursor; i++) {
      const page = await call(path + '/' + job.id + '/entries?cursor=' + encodeURIComponent(cursor));
      cursor = page.next_cursor;
      if (page.data) archive += Buffer.from(page.data, 'base64url').toString();
    }
    assert.ok(!cursor);
    assert.match(archive, /integration.linked/);
    const intents=archive.trim().split('\n').map(x=>JSON.parse(x)).filter(x=>x.table==='delivery_restore_intents').map(x=>x.row)
    assert.ok(intents.some(x=>x.external_id==='888'&&x.operation_id==='d'.repeat(32)))
    assert.ok(intents.some(x=>x.state==='uncertain'))
    assert.ok(intents.every(x=>!('external_url' in x||'session' in x||'snapshot' in x)))

    assert.doesNotMatch(
      archive,
      /private-refresh|private-installation|private-token|delivery_credentials|delivery_jobs|delivery_oauth|delivery_links/,
    );
    await call(path + '/' + job.id + '/cancel', {});
  });
  await t.test(
    'Chrome connects, previews, publishes, reconciles a lost response, syncs, disconnects and switches projects',
    async () => {
      closed = false;
      mode = 'browser';
      await journey(
        String(await mf.ready),
        dir,
        async (token, id) => {
          await run(
            "UPDATE entities SET body=json_set(body,'$.lifecycle','Confirmed','$.answer','Approved answer','$.phase','Current','$.intent','Requested','$.parent','') WHERE kind='rows' AND project=? AND id=?",
            token,
            id,
          );
        },
        async () => {
          closed = true;
          await run('UPDATE delivery_jobs SET due=0');
        },
      );
    },
  );
  t.diagnostic('Scheduled fixture '+JSON.stringify(ticks))
  assert.ok(samples.every((x) => x.calls <= 50));
  t.diagnostic(
    JSON.stringify({
      harnessCpu: process.cpuUsage(startCpu),
      requests: samples.length,
      maxStatements: Math.max(...samples.map((x) => x.statements)),
      maxCalls: Math.max(...samples.map((x) => x.calls)),
      snapshotBytes: (await get('SELECT sum(length(cast(snapshot as blob))) bytes FROM delivery_links'))
        .bytes,
    }),
  );
});
