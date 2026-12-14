import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {execFileSync} from 'node:child_process';

const root=process.cwd();
const wrangler=resolve(root,'node_modules/wrangler/bin/wrangler.js');
const databaseId='812518f0-7ab5-44d6-9dd2-a8339d93e28a';

function run(args,env={}){
  return execFileSync(process.execPath,[wrangler,...args],{cwd:root,encoding:'utf8',env:{...process.env,XDG_CONFIG_HOME:'/tmp/briefready-wrangler-config',WRANGLER_SEND_METRICS:'false',...env}});
}
function config(dir,migrationsDir,label){
  const path=join(dir,`wrangler-${label}.jsonc`);
  writeFileSync(path,JSON.stringify({name:'briefready-upgrade-fixture',main:resolve(root,'src/index.ts'),compatibility_date:'2026-12-12',d1_databases:[{binding:'DB',database_name:'briefready-db',database_id:databaseId,migrations_dir:migrationsDir}]}));
  return path;
}
function execute(configPath,persist,sql){
  const output=run(['d1','execute','briefready-db','--local','--config',configPath,'--persist-to',persist,'--json','--command',sql]);
  const payload=JSON.parse(output.trim());
  return payload.flatMap((result)=>result.results||[]);
}

test('migrations 0010–0018 reconcile seeded 0009-era workspaces without losing domain history',()=>{
  const base=mkdtempSync(join(tmpdir(),'briefready-audit-local-d1-upgrade-'));
  const persist=join(base,'persist');const legacyDir=join(base,'legacy-migrations');const currentDir=join(base,'current-migrations');
  mkdirSync(legacyDir,{recursive:true});mkdirSync(currentDir,{recursive:true});
  const migrationFiles=Array.from({length:18},(_,i)=>`${String(i+1).padStart(4,'0')}_`).map((prefix)=>readdirSync(join(root,'migrations')).find(file=>file.startsWith(prefix)));
  for(const file of migrationFiles.slice(0,9))cpSync(join(root,'migrations',file),join(legacyDir,file));
  for(const file of migrationFiles.slice(9))cpSync(join(root,'migrations',file),join(currentDir,file));
  const legacyConfig=config(base,'./legacy-migrations','legacy');const currentConfig=config(base,'./current-migrations','current');
  let completed=false;
  try{
    run(['d1','migrations','apply','briefready-db','--local','--config',legacyConfig,'--persist-to',persist]);
    const seedPath=join(base,'seed.sql');
    writeFileSync(seedPath,`
      INSERT INTO users(id,handle,password_hash,created) VALUES
        ('u_owner','owner','test-hash-owner','2024-01-01T00:00:00Z'),
        ('u_member','member','test-hash-member','2024-01-01T00:00:00Z'),
        ('u_invite','invitee','test-hash-invite','2024-01-01T00:00:00Z'),
        ('u_expired','expired','test-hash-expired','2024-01-01T00:00:00Z');
      INSERT INTO projects(token,name,type,source,ai,draft,revision,updated) VALUES
        ('p_owned','Legacy Alpha','Website','Alpha source body',0,'Alpha draft',7,'2024-02-01T00:00:00Z'),
        ('p_second','Legacy Beta','Portal','Beta source body',0,'Beta draft',3,'2024-02-02T00:00:00Z'),
        ('p_orphan','Legacy Orphan','Website','Orphan source body',0,'Orphan draft',2,'2024-02-03T00:00:00Z');
      INSERT INTO members(project,user_id,role) VALUES
        ('p_owned','u_owner','Owner'),('p_owned','u_member','Editor'),('p_second','u_owner','Owner');
      INSERT INTO invitations(digest,project,invited,role,expires) VALUES
        ('invite-pending','p_owned','u_invite','Viewer',4102444800),
        ('invite-expired','p_owned','u_expired','Reviewer',1);
      INSERT INTO sessions(digest,user_id,expires) VALUES('legacy-session-digest','u_owner',4102444800);
      INSERT INTO entities(project,kind,id,body) VALUES('p_owned','rows','refunds','{"title":"Refunds","answer":"Approved refund wording","lifecycle":"Confirmed"}');
      INSERT INTO events(project,label,at,before,after) VALUES('p_owned','Requirement approved','2024-02-04T00:00:00Z','old wording','Approved refund wording');
      INSERT INTO snapshots(project,label,at,body) VALUES('p_owned','Approval snapshot','2024-02-04T00:00:00Z','{"approval":"preserve-me"}');
      INSERT INTO sources(id,project,label,removed,current_version_id,created,updated) VALUES('src_legacy','p_owned','source.pdf',0,'ver_two','2024-02-01T00:00:00Z','2024-02-04T00:00:00Z');
      INSERT INTO source_versions(id,source,project,version,filename,ext,mime,size,sha256,stored_key,status,extraction_version,uploaded) VALUES
        ('ver_one','src_legacy','p_owned',1,'source.pdf','pdf','application/pdf',5,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','p_owned/a/a/file.pdf','extracted',NULL,'2024-02-01T00:00:00Z'),
        ('ver_two','src_legacy','p_owned',2,'source.pdf','pdf','application/pdf',5,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','p_owned/b/b/file.pdf','extracted',NULL,'2024-02-04T00:00:00Z');
      INSERT INTO source_extractions(id,version,extractor,extractor_version,status,text,char_count,meta,warnings,created) VALUES
        ('ext_one','ver_one','fixture','1','ok','first extraction',16,'{}','[]','2024-02-01T00:00:00Z'),
        ('ext_two','ver_two','fixture','1','ok','second extraction',17,'{}','[]','2024-02-04T00:00:00Z');
      INSERT INTO source_segments(id,extraction,ordinal,kind,text,start,end,locator) VALUES
        ('seg_one','ext_one',0,'paragraph','first extraction',0,16,'{}'),('seg_two','ext_two',0,'paragraph','second extraction',0,17,'{}');
      INSERT INTO source_events(project,source,version,label,detail,at) VALUES('p_owned','src_legacy','ver_two','version_uploaded','{}','2024-02-04T00:00:00Z');
      INSERT INTO document_store(key,project,sha256,size,chunk_count,chunk_size,uploaded) VALUES('p_owned/file','p_owned','cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',3,1,1048576,'2024-02-04T00:00:00Z');
      INSERT INTO document_chunks(key,chunk_index,data) VALUES('p_owned/file',0,'YWJj');
      INSERT INTO work_items(id,project,kind,version,status,body,actor,at) VALUES('artifact_legacy','p_owned','Artifact',2,'approved','{"text":"approved artifact body"}','u_owner','2024-02-04T00:00:00Z');
      INSERT INTO work_versions(item,version,body,status,actor,at) VALUES('artifact_legacy',2,'{"text":"approved artifact body"}','approved','u_owner','2024-02-04T00:00:00Z');
      INSERT INTO activity(project,actor,action,target,at) VALUES('p_owned','u_owner','Approved artifact','artifact_legacy','2024-02-04T00:00:00Z');
      INSERT INTO notices(project,recipient,message,target,is_read,at) VALUES('p_owned','u_member','Review is complete','artifact_legacy',1,'2024-02-04T00:00:00Z');
      INSERT INTO analysis_runs(id,project,revision,engine_version,prompt_version,status,mode,stats,error,started,finished) VALUES('analysis_legacy','p_owned',7,'engine-v1',NULL,'complete','deterministic','{}',NULL,'2024-02-04T00:00:00Z','2024-02-04T00:01:00Z');
      INSERT INTO findings(id,project,run_id,kind,fingerprint,severity,score,status,requirement,data,evidence,created,updated) VALUES('finding_legacy','p_owned','analysis_legacy','risk','fp-legacy','High',80,'resolved','refunds','{"explanation":"preserve finding"}','[]','2024-02-04T00:00:00Z','2024-02-04T00:01:00Z');
      INSERT INTO semantic_runs(run_id,project,revision,basis_hash,statements,stage,embedding_cursor,candidate_cursor,candidate_count,classified_count,omitted_count,warnings,error,lease,lease_expires,created,updated,embedding_model,preprocessing,classifier_model,prompt_version,candidate_queue,evidence_generation) VALUES
        ('analysis_legacy','p_owned',7,'basis-legacy','[]','complete',1,1,1,1,0,'[]',NULL,'old-lease',4102444800,'2024-02-04T00:00:00Z','2024-02-04T00:01:00Z','model','prep','classifier','prompt','[]',0);
      INSERT INTO semantic_pairs(run_id,project,pair_id,left_id,right_id,reasons,similarity,relation,confidence,explanation,method,model,prompt_version,status,review_note,created,updated) VALUES
        ('analysis_legacy','p_owned','pair_legacy','refunds','returns','[]',0.9,'related_distinct',0.8,'reviewed pair','fixture','model','prompt','accepted','preserve review','2024-02-04T00:00:00Z','2024-02-04T00:01:00Z');
      INSERT INTO semantic_pair_reviews(id,project,run_id,pair_id,actor,action,note,at) VALUES('review_legacy','p_owned','analysis_legacy','pair_legacy','u_member','accept','human approval','2024-02-04T00:01:00Z');
      INSERT INTO project_repairs(project,repair_key,version,body,actor,at) VALUES('p_owned','repair-legacy',1,'{"repair":"keep"}','u_owner','2024-02-04T00:00:00Z');
    `);
    run(['d1','execute','briefready-db','--local','--config',legacyConfig,'--persist-to',persist,'--file',seedPath]);
    const before=execute(legacyConfig,persist,`SELECT (SELECT body FROM entities WHERE project='p_owned' AND kind='rows' AND id='refunds') AS requirement,
      (SELECT body FROM snapshots WHERE project='p_owned') AS snapshot,(SELECT text FROM source_extractions WHERE id='ext_two') AS extraction,
      (SELECT body FROM work_versions WHERE item='artifact_legacy' AND version=2) AS artifact,
      (SELECT explanation FROM semantic_pairs WHERE pair_id='pair_legacy') AS semantic_pair,(SELECT count(*) FROM source_segments WHERE extraction IN ('ext_one','ext_two')) AS segment_count`);
    run(['d1','migrations','apply','briefready-db','--local','--config',currentConfig,'--persist-to',persist]);
    const after=execute(currentConfig,persist,`SELECT (SELECT body FROM entities WHERE project='p_owned' AND kind='rows' AND id='refunds') AS requirement,
      (SELECT body FROM snapshots WHERE project='p_owned') AS snapshot,(SELECT text FROM source_extractions WHERE id='ext_two') AS extraction,
      (SELECT body FROM work_versions WHERE item='artifact_legacy' AND version=2) AS artifact,
      (SELECT explanation FROM semantic_pairs WHERE pair_id='pair_legacy') AS semantic_pair,(SELECT count(*) FROM source_segments WHERE extraction IN ('ext_one','ext_two')) AS segment_count`);
    assert.deepEqual(after,before,'domain bodies, approved artifact versions, semantic history and segment counts must remain byte-for-byte stable');
    const reconciliation=execute(currentConfig,persist,`SELECT p.token,p.organization_id,o.kind FROM projects p JOIN organizations o ON o.id=p.organization_id ORDER BY p.token`);
    assert.deepEqual(reconciliation,[
      {token:'p_orphan',organization_id:'legacy:p_orphan',kind:'quarantine'},
      {token:'p_owned',organization_id:'legacy:p_owned',kind:'personal'},
      {token:'p_second',organization_id:'legacy:p_second',kind:'personal'},
    ]);
    const membership=execute(currentConfig,persist,`SELECT organization_id,user_id,role FROM organization_members ORDER BY organization_id,user_id`);
    assert.deepEqual(membership,[
      {organization_id:'legacy:p_owned',user_id:'u_member',role:'Member'},
      {organization_id:'legacy:p_owned',user_id:'u_owner',role:'Owner'},
      {organization_id:'legacy:p_second',user_id:'u_owner',role:'Owner'},
    ],'membership is preserved only for actual project members; pending and expired invitees do not gain access');
    assert.equal(execute(currentConfig,persist,`SELECT id FROM sessions WHERE digest='legacy-session-digest' AND id IS NOT NULL AND last_seen<>'' AND created<>''`).length,1);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM source_versions WHERE project='p_owned'`)[0].n,2);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM semantic_pair_reviews WHERE project='p_owned'`)[0].n,1);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM findings WHERE project='p_owned'`)[0].n,1);
    assert.deepEqual(execute(currentConfig,persist,'PRAGMA foreign_key_check'),[]);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM projects p LEFT JOIN organizations o ON o.id=p.organization_id WHERE o.id IS NULL`)[0].n,0);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM projects p JOIN organizations o ON o.id=p.organization_id WHERE o.kind<>'quarantine' AND o.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM members m JOIN organization_members om ON om.user_id=m.user_id AND om.organization_id=p.organization_id WHERE m.project=p.token AND m.role='Owner')`)[0].n,0);
    completed=true;
  }finally{if(completed)rmSync(base,{recursive:true,force:true});else process.stderr.write(`Retained failed migration fixture at ${base}\n`);}
});

test('migrations 0008–0018 upgrade a seeded 0007 semantic workspace without losing reviews',()=>{
  const base=mkdtempSync(join(tmpdir(),'briefready-audit-local-d1-upgrade-0007-'));
  const persist=join(base,'persist');const legacyDir=join(base,'legacy-migrations');const currentDir=join(base,'current-migrations');
  mkdirSync(legacyDir,{recursive:true});mkdirSync(currentDir,{recursive:true});
  const migrationFiles=Array.from({length:18},(_,i)=>`${String(i+1).padStart(4,'0')}_`).map((prefix)=>readdirSync(join(root,'migrations')).find(file=>file.startsWith(prefix)));
  for(const file of migrationFiles.slice(0,7))cpSync(join(root,'migrations',file),join(legacyDir,file));
  for(const file of migrationFiles.slice(7))cpSync(join(root,'migrations',file),join(currentDir,file));
  const legacyConfig=config(base,'./legacy-migrations','legacy');const currentConfig=config(base,'./current-migrations','current');let completed=false;
  try{
    run(['d1','migrations','apply','briefready-db','--local','--config',legacyConfig,'--persist-to',persist]);
    const seedPath=join(base,'seed-0007.sql');
    writeFileSync(seedPath,`
      INSERT INTO users(id,handle,password_hash,created) VALUES('v7_owner','v7owner','old-legacy-hash','2024-01-01T00:00:00Z');
      INSERT INTO projects(token,name,type,source,ai,draft,revision,updated) VALUES('v7_project','Schema seven project','Website','Keep this project body',0,'Draft before upgrade',4,'2024-03-01T00:00:00Z');
      INSERT INTO members(project,user_id,role) VALUES('v7_project','v7_owner','Owner');
      INSERT INTO entities(project,kind,id,body) VALUES('v7_project','rows','approved','{"answer":"Keep approved wording","lifecycle":"Confirmed"}');
      INSERT INTO analysis_runs(id,project,revision,engine_version,prompt_version,status,mode,stats,error,started,finished) VALUES('v7_analysis','v7_project',4,'engine-v1','prompt-v1','complete','semantic','{}',NULL,'2024-03-01T00:00:00Z','2024-03-01T00:01:00Z');
      INSERT INTO semantic_runs(run_id,project,revision,basis_hash,statements,stage,embedding_cursor,candidate_cursor,candidate_count,classified_count,omitted_count,warnings,error,lease,lease_expires,created,updated) VALUES
        ('v7_analysis','v7_project',4,'basis-v7','[]','complete',2,3,3,3,0,'[]',NULL,NULL,NULL,'2024-03-01T00:00:00Z','2024-03-01T00:01:00Z');
      INSERT INTO semantic_pairs(run_id,project,pair_id,left_id,right_id,reasons,similarity,relation,confidence,explanation,method,model,prompt_version,status,review_note,created,updated) VALUES
        ('v7_analysis','v7_project','v7_pair','approved','other','[]',0.8,'related_distinct',0.75,'Keep this semantic outcome','fixture','old-model','prompt-v1','dismissed','review rationale','2024-03-01T00:00:00Z','2024-03-01T00:01:00Z');
      INSERT INTO semantic_pair_reviews(id,project,run_id,pair_id,actor,action,note,at) VALUES('v7_review','v7_project','v7_analysis','v7_pair','v7_owner','dismiss','Keep review history','2024-03-01T00:01:00Z');
    `);
    run(['d1','execute','briefready-db','--local','--config',legacyConfig,'--persist-to',persist,'--file',seedPath]);
    run(['d1','migrations','apply','briefready-db','--local','--config',currentConfig,'--persist-to',persist]);
    const retained=execute(currentConfig,persist,`SELECT p.token,p.name,p.source,p.draft,p.revision,e.body AS decision,s.stage,s.candidate_count,x.relation,x.explanation,x.status,r.action,r.note FROM projects p
      JOIN entities e ON e.project=p.token AND e.kind='rows' AND e.id='approved'
      JOIN semantic_runs s ON s.project=p.token AND s.run_id='v7_analysis'
      JOIN semantic_pairs x ON x.project=p.token AND x.pair_id='v7_pair'
      JOIN semantic_pair_reviews r ON r.project=p.token AND r.pair_id='v7_pair' WHERE p.token='v7_project'`);
    assert.deepEqual(retained,[{token:'v7_project',name:'Schema seven project',source:'Keep this project body',draft:'Draft before upgrade',revision:4,decision:'{"answer":"Keep approved wording","lifecycle":"Confirmed"}',stage:'complete',candidate_count:3,relation:'related_distinct',explanation:'Keep this semantic outcome',status:'dismissed',action:'dismiss',note:'Keep review history'}]);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='semantic_run_vectors'`)[0].n,1);
    assert.equal(execute(currentConfig,persist,`SELECT count(*) AS n FROM pragma_table_info('semantic_runs') WHERE name='evidence_generation'`)[0].n,1);
    assert.equal(execute(currentConfig,persist,`SELECT organization_id FROM projects WHERE token='v7_project'`)[0].organization_id,'legacy:v7_project');
    assert.deepEqual(execute(currentConfig,persist,'PRAGMA foreign_key_check'),[]);
    completed=true;
  }finally{if(completed)rmSync(base,{recursive:true,force:true});else process.stderr.write(`Retained failed 0007 migration fixture at ${base}\n`);}
});
