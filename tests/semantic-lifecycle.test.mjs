import {checkRoutes} from './phase7-routes.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

test('semantic API progresses through durable vectors, resume, cancel, stale evidence and rolling caps', async t=>{
  const dir=mkdtempSync('/tmp/briefready-audit-local-d1-semantic-');
  const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
    import app from './src/index.ts';
    import {measuredDatabase} from './tests/phase7-metrics.mjs';
    import {GroqPairClassifier} from './src/intelligence/classifier.ts';
    GroqPairClassifier.prototype.classify=async function(pairs){
      const mode=await this.env.DB.prepare("SELECT mode FROM fixture").first("mode");
      if(mode==='failure')throw Error('sensitive fixture error');
      const results=pairs.map(([a,b])=>({
      leftId:a.id,rightId:b.id,relation:'related_distinct',confidence:0.8,method:'model',
      explanation:a.id+' vs '+b.id,model:'fixture',promptVersion:'fixture'
    })).reverse();
      if(mode==='foreign')results[0].leftId='foreign';
      if(mode==='duplicate')results.push(results[0]);
      if(mode==='missing')results.pop();
      return results;
    };
    const AI={run:async (_,input)=>({data:input.text.map(()=>Array(384).fill(1))})};
    export default {async fetch(req,env,ctx){
      const metrics={calls:0,statements:0};
      const response=await app.fetch(req,{...env,AI,DB:measuredDatabase(env.DB,metrics),GROQ_API_KEY:'fixture'},ctx);
      const copy=new Response(response.body,response);
      copy.headers.set('x-fixture-d1',JSON.stringify(metrics));
      return copy;
    }};
  `},external:['node:crypto'],bundle:true,format:'esm',write:false});
  const mf=new Miniflare({...convertV4MiniflareOptions({modules:true,compatibilityFlags:['nodejs_compat'],script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-12',
    d1Databases:['DB'],bindings:{BRIEFREADY_CSRF_SECRET:randomBytes(32).toString('hex')},
    outboundService:()=>{throw Error('Unexpected external request')}}),resourcePersistencePath:dir});
  t.after(async()=>{await mf.dispose();rmSync(dir,{recursive:true,force:true})});
  const db=await mf.getD1Database('DB');
  const sql=JSON.parse(execFileSync('python3',['-c',String.raw`
import sqlite3,json,pathlib
statements=[]
for path in sorted(pathlib.Path("migrations").glob("*.sql")):
    query=""
    for ch in path.read_text():
        query+=ch
        if ch==";" and sqlite3.complete_statement(query):
            statements.append(query.strip())
            query=""
print(json.dumps(statements))
`],{encoding:'utf8'}));
  for(const statement of sql)await db.prepare(statement).run();
  await db.prepare("CREATE TABLE fixture(mode TEXT)").run();
  await db.prepare("INSERT INTO fixture VALUES('normal')").run();
  const origin='http://127.0.0.1';
  const headers={Origin:origin,'Content-Type':'application/json'};
  const samples=[];
  async function call(path,body,expected=200){
    const begin=performance.now();
    const res=await mf.dispatchFetch(origin+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)});
    const data=await res.json();
    const metrics=JSON.parse(res.headers.get('x-fixture-d1'));
    samples.push({...metrics,ms:Math.round(performance.now()-begin)});
    if(expected)assert.equal(res.status,expected,path+' '+JSON.stringify(data).slice(0,300));
    if(res.headers.has('set-cookie'))headers.Cookie=res.headers.get('set-cookie').split(';')[0];
    return {data,status:res.status};
  }
  await call('/api/v1/account/signup',{handle:'semanticfixture',password:'Local-Only-Password!'},201);
  headers['X-CSRF-Token']=(await call('/api/v1/account/csrf')).data.token;
  const {data:p}=await call('/api/projects',{name:'Fixture',source:'Build a landing page with mobile design and hosting.'});
  const token=p.token,revision=p.revision;
  await db.prepare('UPDATE projects SET ai=1 WHERE token=?').bind(token).run();
  await db.prepare("UPDATE entities SET body=json_set(body,'$.lifecycle','Confirmed','$.answer','Launch the campaign with approved '||id) WHERE project=? AND kind='rows'").bind(token).run();
  const root='/api/v1/projects/'+token+'/analysis';
  const start=async()=> (await call(root,{revision,mode:'semantic'},202)).data.run.id;
  const step=async(id,expected=200)=>(await call(root+'/'+id+'/step',{revision},expected)).data;
  const vectors=id=>db.prepare('SELECT count(*) AS n FROM semantic_run_vectors WHERE run_id=? AND typeof(vector)=\'blob\' AND length(vector)=1536').bind(id).first('n');
  await db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000)
    INSERT INTO semantic_embeddings(project,content_hash,model,preprocessing,dimensions,vector,created)
    SELECT ?, 'fixture'||i,'fixture','fixture',384,zeroblob(1536),datetime('now') FROM n`).bind(token).run();
  const id=await start();
  let progress=await step(id);
  assert.equal(progress.status,'running');
  assert.ok(await vectors(id)>0);
  assert.equal((await call(root+'/latest')).data.run.status,'running');
  for(let i=0;i<30&&progress.status==='running';i++)progress=await step(id);
  assert.equal(progress.status,'succeeded',JSON.stringify(progress.semantic.coverage));
  assert.equal(progress.semantic.stage,'complete');
  assert.ok(progress.semantic.comparisons.length>1);
  for(const pair of progress.semantic.comparisons)assert.equal(pair.explanation,pair.left.id+' vs '+pair.right.id);
  // Exercise the actual stored rows through the offline exporter and evaluator
  // reader. No gold labels or accuracy claims are made for these fixtures.
  const saved=await db.prepare('SELECT * FROM semantic_runs WHERE run_id=?').bind(id).first();
  const savedPairs=(await db.prepare('SELECT * FROM semantic_pairs WHERE run_id=?').bind(id).all()).results;
  const exported=execFileSync('python3',['-B','-c',`
import json,sys,pathlib
sys.path.insert(0,'scripts')
from export_semantic_predictions import predictions
from Anushree.evaluate_semantic_phase6 import read_outputs
run,pairs=json.load(sys.stdin)
texts={s['id']:s['text'] for s in json.loads(run['statements'])}
cases=[dict(case_id='retrieved',left_text=texts[pairs[0]['right_id']],right_text=texts[pairs[0]['left_id']]),
       dict(case_id='absent',left_text='absent-left',right_text='absent-right')]
out=predictions(run,pairs,cases,'fixture')
path=pathlib.Path(sys.argv[1])/'predictions.json'
path.write_text(json.dumps(out))
print(json.dumps(read_outputs(path,dict(manifest_sha256='fixture'))))
`,dir],{input:JSON.stringify([saved,savedPairs]),encoding:'utf8'});
  assert.equal(JSON.parse(exported).retrieved.relation,savedPairs[0].relation);
  assert.equal(JSON.parse(exported).absent.candidate,false);
  const review=root+'/'+id+'/comparisons/'+progress.semantic.comparisons[0].id+'/review';
  await call(review,{revision,action:'accept',note:'private review content'});
  await call(review,{revision,action:'accept'},409);
  const auditRoot='/api/v1/organizations/'+p.organization_id+'/audit?limit=1';
  const first=(await call(auditRoot)).data;
  assert.equal(first.events[0].action,'semantic.reviewed');
  assert.doesNotMatch(JSON.stringify(first),/private review content/);
  const second=(await call(auditRoot+'&'+new URLSearchParams(first.next_cursor))).data;
  assert.equal(second.events[0].action,'semantic.started');
  assert.equal(second.events[0].actor,first.events[0].actor);
  assert.ok(first.events[0].actor);
  await assert.rejects(db.prepare("UPDATE audit_events SET detail='{}'").run(),/append-only/);
  await assert.rejects(db.prepare("DELETE FROM audit_events").run(),/append-only/);
  assert.equal(await vectors(id),0);
  const cancelled=await start();
  await step(cancelled);
  await call(root+'/'+cancelled+'/cancel',{revision});
  assert.equal((await step(cancelled)).status,'cancelled');
  assert.equal(await vectors(cancelled),0);
  const stale=await start();
  await step(stale);
  await db.prepare('UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=?').bind(token).run();
  await step(stale,409);
  assert.equal((await step(stale)).status,'stale');
  assert.equal(await vectors(stale),0);
  const attempts=await Promise.all(Array.from({length:3},()=>call(root,{revision,mode:'semantic'},0)));
  assert.deepEqual(attempts.map(x=>x.status).sort(),[202,202,429]);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM semantic_budget_reservations').first('n'),10);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM audit_events WHERE action='semantic.started'").first('n'),5);
  const expireBudget=()=>db.prepare("UPDATE semantic_budget_reservations SET created=unixepoch()-86400").run();
  await expireBudget();
  for(const mode of ['foreign','missing','duplicate','failure']){
    await db.prepare('UPDATE fixture SET mode=?').bind(mode).run();
    const run=await start();
    let result=await step(run);
    for(let i=0;i<30&&result.status==='running';i++)result=await step(run);
    assert.equal(result.status,'partial');
    assert.ok(result.semantic.comparisons.some(pair=>pair.relation==='uncertain'));
    assert.doesNotMatch(JSON.stringify(result),/sensitive fixture/);
    assert.equal(await vectors(run),0);
  }
  assert.equal(await db.prepare('SELECT count(*) AS n FROM semantic_embeddings').first('n'),5000);
  await expireBudget();
  for(const mode of ['model','expired','consent']){
    const run=await start();
    await step(run);
    if(mode==='consent')await db.prepare('UPDATE projects SET ai=0').run();
    else await db.prepare("UPDATE semantic_runs SET "+(mode==='model'?"classifier_model='changed'":"updated=datetime('now','-2 days')")+" WHERE run_id=?").bind(run).run();
    await step(run,mode==='consent'?403:409);
    assert.equal(await vectors(run),0);
    assert.equal((await step(run)).status,'stale');
    await db.prepare('UPDATE projects SET ai=1').run();
  }
  await expireBudget();
  await db.prepare("CREATE TRIGGER expire_lease AFTER UPDATE OF lease ON semantic_runs WHEN NEW.lease IS NOT NULL BEGIN UPDATE semantic_runs SET lease_expires=0 WHERE run_id=NEW.run_id; END").run();
  const race=await start();
  const denied=await step(race,409);
  assert.equal(denied.semantic,undefined);
  assert.equal(await vectors(race),0);
  await db.prepare('DROP TRIGGER expire_lease').run();
  assert.equal((await step(race)).status,'running');
  await call(root+'/'+race+'/cancel',{revision});
  // Use a real second account with its own workspace and a valid CSRF token.
  const ownerHeaders={...headers};
  const guest=(await call('/api/v1/account/signup',{handle:'independentguest',password:'Local-Only-Password!'},201)).data;
  headers['X-CSRF-Token']=(await call('/api/v1/account/csrf')).data.token;
  const guestHeaders={...headers};
  const org='/api/v1/organizations/'+p.organization_id;
  const project='/api/v1/projects/'+token;
  const before=async()=>Promise.all([
    db.prepare('SELECT revision FROM projects WHERE token=?').bind(token).first('revision'),
    db.prepare('SELECT count(*) AS n FROM audit_events WHERE organization_id=?').bind(p.organization_id).first('n'),
    db.prepare('SELECT count(*) AS n FROM semantic_pair_reviews WHERE run_id=?').bind(id).first('n'),
    db.prepare('SELECT count(*) AS n FROM invitations WHERE project=?').bind(token).first('n')
  ]);
  const recipient=await db.prepare("SELECT id FROM users WHERE handle='semanticfixture'").first('id');
  await db.prepare("INSERT INTO notices(id,project,recipient,message,target,at) VALUES(99,?,?,'private notice','artifact',datetime('now'))").bind(token,recipient).run();
  await db.prepare("INSERT INTO work_items VALUES('artifact',?,'Artifact',1,'approved','{}',?,datetime('now'))").bind(token,recipient).run();
  await db.prepare("INSERT INTO snapshots(id,project,label,at,body) VALUES(99,?,'snapshot',datetime('now'),'{}')").bind(token).run();
  await checkRoutes(t,{db,mf,origin,ownerHeaders,guestHeaders,p,recipient,id,pair:progress.semantic.comparisons[0].id});
  const baseline=await before();
  for(const path of [org+'/members',org+'/projects',org+'/audit',root+'/latest',project+'/findings',
    project+'/sources',project+'/studio/items/artifact/export/json','/api/projects/'+token+'/work/version/99',project+'/studio/traceability','/api/projects/'+token+'/work/history']){
    await call(path,undefined,404);
  }
  for(const [path,body] of [[review,{revision,action:'accept'}],[root+'/'+id+'/step',{revision}],
    [root+'/'+id+'/cancel',{revision}],[root,{revision,mode:'semantic'}],
    [project+'/studio/team/invite',{handle:'independentguest',role:'Owner'}],
    [org+'/invitations',{handle:'independentguest',role:'Member'}],
    ['/api/projects/'+token+'/assistant',{message:'give me more suggestions'}]]){
    await call(path,body,404);
  }
  await call(project+'/studio/notifications/99/read',{},404);
  assert.equal(await db.prepare('SELECT is_read FROM notices WHERE id=99').first('is_read'),0);
  assert.deepEqual(await before(),baseline);
  Object.assign(headers,ownerHeaders);
  await call(project+'/studio/notifications/99/read',{});
  assert.equal(await db.prepare('SELECT is_read FROM notices WHERE id=99').first('is_read'),1);
  await call(project+'/studio/items/artifact/export/json');
  assert.equal(await db.prepare("SELECT actor FROM audit_events WHERE action='artifact.exported'").first('actor'),recipient);
  // Two owners concurrently demote themselves. Exactly one must remain.
  const team=(await call('/api/v1/organizations',{name:'Race test'},201)).data.id;
  const owner=await db.prepare('SELECT id FROM users WHERE handle=?').bind('semanticfixture').first('id');
  await db.prepare("INSERT INTO organization_members VALUES(?,?,'Owner',datetime('now'))").bind(team,guest.id).run();
  const demote=(who,h)=>mf.dispatchFetch(origin+'/api/v1/organizations/'+team+'/members/'+who,{
    method:'PATCH',headers:h,body:JSON.stringify({role:'Member'})}).then(r=>r.status);
  assert.deepEqual((await Promise.all([demote(owner,ownerHeaders),demote(guest.id,guestHeaders)])).sort(),[200,409]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM organization_members WHERE role='Owner' AND organization_id=?").bind(team).first('n'),1);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM audit_events WHERE action='organization.member_role_changed' AND organization_id=?").bind(team).first('n'),1);
  await expireBudget();
  await db.prepare(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<19)
    INSERT INTO semantic_budget_reservations SELECT ?,'slot'||n,unixepoch() FROM slots`).bind('account:'+owner).run();
  const accountStarts=await Promise.all([1,2].map(()=>call(root,{revision,mode:'semantic'},0)));
  assert.deepEqual(accountStarts.map(a=>a.status).sort(),[202,429]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM semantic_budget_reservations WHERE scope=? AND created>unixepoch()-86400").bind('account:'+owner).first('n'),20);
  await expireBudget();
  await db.prepare(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<19)
    INSERT INTO semantic_budget_reservations SELECT 'project:other'||n,'global'||n,unixepoch() FROM slots`).run();
  const deploymentStarts=await Promise.all([1,2].map(()=>call(root,{revision,mode:'semantic'},0)));
  assert.deepEqual(deploymentStarts.map(a=>a.status).sort(),[202,429]);
  await expireBudget();
  for(const mode of ['cancel','revoke','generation']){
    const runId=await start();
    const action={
      cancel:"UPDATE semantic_runs SET stage='cancelled',lease=NULL WHERE run_id=NEW.run_id; UPDATE analysis_runs SET status='cancelled' WHERE id=NEW.run_id;",
      revoke:"UPDATE members SET role='Viewer' WHERE project=NEW.project;",
      generation:"UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=NEW.project;"
    }[mode];
    await db.prepare('CREATE TRIGGER change_while_leased AFTER UPDATE OF lease ON semantic_runs WHEN NEW.lease IS NOT NULL BEGIN '+action+' END').run();
    const rejected=await step(runId,409);
    assert.equal(rejected.semantic,undefined);
    assert.equal(await vectors(runId),0);
    await db.prepare('DROP TRIGGER change_while_leased').run();
    if(mode==='cancel')assert.equal((await step(runId)).status,'cancelled');
    if(mode==='revoke'){
      await step(runId,403);
      await db.prepare("UPDATE members SET role='Owner' WHERE project=?").bind(token).run();
    }
    if(mode==='generation')await step(runId,409);
  }
  const backup=(await call(org+'/backups',{password:'Local-Only-Password!'},201)).data;
  await db.prepare("UPDATE members SET role='Viewer' WHERE project=?").bind(token).run();
  await call(org+'/backups/'+backup.id+'/entries?cursor='+encodeURIComponent(backup.cursor),undefined,404);
  assert.equal(await db.prepare('SELECT page_no FROM workspace_backup_runs WHERE id=?').bind(backup.id).first('page_no'),0);
  await db.prepare("UPDATE members SET role='Owner' WHERE project=?").bind(token).run();
  await call(org+'/backups/'+backup.id+'/cancel',{});
  // Exercise page-size splitting and a real oversize row on an otherwise
  // authorized export. Preserve the domain while testing failed downloads.
  const insertEvent=db.prepare("INSERT INTO events(project,label,at,before,after) VALUES(?, 'limit-fixture',datetime('now'),'',?)");
  await db.batch([insertEvent.bind(token,'x'.repeat(60000)),insertEvent.bind(token,'y'.repeat(60000)),
    insertEvent.bind(token,'z'.repeat(98304))]);
  const job=(await call(org+'/backups',{password:'Local-Only-Password!'},201)).data;
  let cursor=job.cursor;
  let eventPages=0, rejectedOversize=false;
  for(let i=0;i<25 && cursor;i++){
    const page=await call(org+'/backups/'+job.id+'/entries?cursor='+encodeURIComponent(cursor),undefined,0);
    if(page.status===413){
      assert.match(page.data.detail,/single events record/);
      rejectedOversize=true;
      break;
    }
    assert.equal(page.status,200);
    assert.ok(page.data.bytes<=98304);
    if(page.data.path?.startsWith('events/'))eventPages++;
    cursor=page.data.next_cursor;
  }
  assert.equal(rejectedOversize,true);
  assert.ok(eventPages>=2);
  assert.ok(cursor);
  await call(org+'/backups/'+job.id+'/finalize',{manifest:{}},409);
  await call(org+'/backups/'+job.id+'/cancel',{});
  assert.equal(await db.prepare("SELECT count(*) AS n FROM events WHERE label='limit-fixture'").first('n'),3);
  const password='Rotated-Local-Password!';
  await call('/api/v1/account/password',{current_password:'Local-Only-Password!',new_password:password});
  await call(root,{revision,mode:'semantic'},403);
  headers['X-CSRF-Token']=(await call('/api/v1/account/csrf')).data.token;
  await call('/api/v1/account/sessions/revoke-others',{});
  for(const expression of ["last_seen=datetime('now','-31 minutes')","expires=unixepoch()-1","security_version=0"]){
    await db.prepare('UPDATE sessions SET '+expression).run();
    await call('/api/v1/account/csrf',undefined,401);
    await call('/api/v1/account/signin',{handle:'semanticfixture',password});
  }
  const max=key=>Math.max(...samples.map(sample=>sample[key]));
  t.diagnostic('Measured handler calls '+JSON.stringify({samples:samples.length,maxStatements:max('statements'),
    maxD1Calls:max('calls'),maxWallMs:max('ms'),p50WallMs:samples.map(x=>x.ms).sort((a,b)=>a-b)[Math.floor(samples.length/2)]}));
});
