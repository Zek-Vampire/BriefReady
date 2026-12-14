import {readFileSync, readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Inspect route registrations in the checkout. A new parameter or access class
// must be assigned a fixture before this matrix can pass.
function inventory(){
  const registrations=[];
  for(const file of readdirSync('src',{recursive:true}).filter(f=>f.endsWith('.ts'))){
    const source=readFileSync('src/'+file,'utf8');
    for(const [,verb,path] of source.matchAll(/\bapp\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g))
      registrations.push({method:verb.toUpperCase(),path});
  }
  const review=readFileSync('docs/PHASE_7_ROUTES.md','utf8');
  const reviewed=Array.from(review.matchAll(/^\| ([A-Z]+) \| `([^`]+)` \|/gm),([,method,path])=>method+' '+path);
  assert.ok(reviewed.length>0);
  assert.deepEqual(registrations.map(({method,path})=>method+' '+path).sort(),reviewed.sort(),
    'Review access and audit coverage in docs/PHASE_7_ROUTES.md');
  return registrations;
}

async function fingerprint(db){
  const tables=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const hash=createHash('sha256');
  for(const {name} of tables.results){
    if(['auth_rate_limits','security_events','sessions','semantic_embeddings'].includes(name))continue;
    assert.match(name,/^[a-zA-Z0-9_]+$/);
    hash.update(name).update(JSON.stringify((await db.prepare('SELECT * FROM '+name).all()).results));
  }
  return hash.digest('hex');
}

export async function checkRoutes(t,{db,mf,origin,ownerHeaders,guestHeaders,p,recipient,id,pair}){
  const password='Local-Only-Password!';
  const api=async(method,path,headers,body={})=>{
    const response=await mf.dispatchFetch(origin+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(body)});
    const data=await response.json();
    return {status:response.status,data};
  };
  const base='/api/v1/projects/'+p.token;
  const uploaded=await mf.dispatchFetch(origin+base+'/sources?filename=fixture.txt',{method:'POST',
    headers:{...ownerHeaders,'Content-Type':'application/octet-stream'},body:'Private route fixture'});
  assert.equal(uploaded.status,201);
  const {source,version}=await uploaded.json();
  const org='/api/v1/organizations/'+p.organization_id;
  const backup=await api('POST',org+'/backups',ownerHeaders,{password});
  assert.equal(backup.status,201);
  const session=(await api('GET','/api/v1/account/sessions',ownerHeaders)).data.sessions[0];
  const requirement=await db.prepare("SELECT id FROM entities WHERE project=? AND kind='rows' LIMIT 1").bind(p.token).first('id');
  await db.prepare("INSERT INTO findings VALUES('matrix',?,?,'risk','matrix','High',1,'open',NULL,'{}','[]',datetime('now'),datetime('now'))").bind(p.token,id).run();
  const params={token:p.token,organization:p.organization_id,uid:recipient,source:source.id,
    source_id:source.id,version_id:version.id,extraction_id:version.extraction.id,
    run_id:id,pair_id:pair,finding_id:'matrix',version:99,action:'update',requirement,fmt:'json',before:1,after:1};
  const credential=new Set(['/api/v1/account/signup','/api/v1/account/signin','/api/v1/account/recovery/reset']);
  const opened=new Set(['/api/health','/api/v1/meta','/api/v1/account/session','/api/v1/account/signout']);
  const unauth={Origin:origin,'Content-Type':'application/json'};
  const body={password,role:'Member',handle:'independentguest',name:'fixture',invitation:'invalid-invite-fixture',source:'private',organization_id:p.organization_id};
  const before=await fingerprint(db);
  const counts={registered:0,anonymous:0,foreign:0,origin:0,csrf:0};
  for(const {method,path} of inventory()){
    counts.registered++;
    if(['/api/integrations/callback/github','/api/integrations/callback/jira'].includes(path)){
      const response=await mf.dispatchFetch(origin+path);
      assert.equal(response.status,200);
      assert.match(response.headers.get('content-security-policy'),/default-src 'none'/);
      continue;
    }
    if(['/api/integrations/webhooks/github','/api/integrations/webhooks/jira'].includes(path)){
      assert.equal((await api(method,path,{})).status,503);
      continue;
    }
    const key=path.includes('/notifications/')?99:path.includes('/items/')?'artifact':requirement;
    const values={...params,key,id:path.includes('/sessions/')?session.id:backup.data.id};
    const url=path.replace(/:(\w+)/g,(_,name)=>{
      assert.ok(values[name],path+' missing '+name);
      return encodeURIComponent(values[name]);
    });
    const expect=async(headers,status)=>{
      const res=await api(method,url,headers,body);
      assert.equal(res.status,status,method+' '+path+' '+res.data.detail);
      return res.data;
    };
    if(method!=='GET'){
      await expect({...guestHeaders,Origin:origin+'/path'},403);
      counts.origin++;
      if(!credential.has(path)){
        const denial=await expect({...guestHeaders,'X-CSRF-Token':''},403);
        assert.equal(denial.code,'csrf_invalid',path);
        counts.csrf++;
      }
    }
    if(opened.has(path)||credential.has(path))continue;
    await expect(unauth,401);
    counts.anonymous++;
    if(path.includes('/:token')||path.includes('/:organization')||path==='/api/projects'||path.includes('/sessions/:id')||path.includes('/account/join')){
      const denial=await expect(guestHeaders,404);
      if(path.includes('/:token'))assert.equal(denial.detail,'Project unavailable.',path);
      assert.doesNotMatch(JSON.stringify(denial),/Private route fixture|semanticfixture/);
      counts.foreign++;
    }else{
      assert.match(path,/^\/api\/v1\/(account\/(csrf|sessions|sessions\/revoke-others|password|recovery\/codes|projects)|organizations)$/);
    }
  }
  assert.equal(await fingerprint(db),before);
  t.diagnostic('Route checks '+JSON.stringify(counts));
  await api('POST',org+'/backups/'+backup.data.id+'/cancel',ownerHeaders);

  const signed=await mf.dispatchFetch(origin+'/api/v1/account/signin',{method:'POST',headers:unauth,
    body:JSON.stringify({handle:'semanticfixture',password})});
  assert.equal(signed.status,200);
  const victim={...unauth,Cookie:signed.headers.get('set-cookie').split(';')[0]};
  const target=(await api('GET','/api/v1/account/sessions',victim)).data.sessions.find(s=>s.current);
  const revoke=()=>api('DELETE','/api/v1/account/sessions/'+target.id,ownerHeaders);
  const statuses=(await Promise.all([revoke(),revoke()])).map(r=>r.status).sort();
  assert.equal(statuses[0],200);
  assert.ok([404,409].includes(statuses[1]));
  assert.equal((await api('GET','/api/v1/account/csrf',victim)).status,401);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM security_events WHERE action='session_revoked' AND json_extract(detail,'$.session_id')=?").bind(target.id).first('n'),1);
}
