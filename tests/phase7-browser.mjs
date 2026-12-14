import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {writeFileSync,readFileSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
const socket=createServer().listen(0,'127.0.0.1');
await once(socket,'listening');
const port=String(socket.address().port);
await new Promise(resolve=>socket.close(resolve));
const base='http://127.0.0.1:'+port;
const dir=mkdtempSync('/tmp/briefready-audit-local-d1-browser-');
const config=dir+'/wrangler.jsonc';
const env={...process.env,WRANGLER_SEND_METRICS:'false',XDG_CONFIG_HOME:dir};
const wrangler=resolve('node_modules/wrangler/bin/wrangler.js');
writeFileSync(config,JSON.stringify({name:'local-console-test',main:resolve('src/index.ts'),
  compatibility_date:'2026-12-12',compatibility_flags:['nodejs_compat'],
  vars:{BRIEFREADY_CSRF_SECRET:crypto.randomUUID().replaceAll('-','').repeat(2)},
  d1_databases:[{binding:'DB',database_name:'test-db',database_id:crypto.randomUUID(),migrations_dir:resolve('migrations')}],
  assets:{directory:resolve('Godson/dist'),not_found_handling:'single-page-application'}}));
const local=['--local','--config',config,'--persist-to',dir];
execFileSync(process.execPath,[wrangler,'d1','migrations','apply','test-db',...local],{env,cwd:dir,stdio:['ignore','ignore','inherit']});
let worker=spawn(process.execPath,[wrangler,'dev',...local,'--port',port],{cwd:dir,env,stdio:['ignore','pipe','inherit']});
worker.stdout.resume();
let consoleProcess;
async function stop(proc){
 if(proc && proc.exitCode===null && !proc.signalCode){const done=once(proc,'exit');proc.kill();await done}
}
const chrome=spawn('google-chrome',['--headless','--disable-background-networking','--disable-sync','--no-first-run','--user-data-dir='+dir,'--remote-debugging-pipe','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
const pending=new Map();const unsuccessful=[];let buf='',id=0,sid;
chrome.stdio[4].setEncoding('utf8').on('data',chunk=>{
 const frames=(buf+chunk).split('\0');buf=frames.pop();
 for(const frame of frames){
   const m=JSON.parse(frame);
   if(m.method==='Network.responseReceived'&&m.params.response.status>=400){
     const {url,status,mimeType}=m.params.response;
     const path=new URL(url).pathname.replace(/\/(bkp_[^/]+|[A-Za-z0-9_-]{24,})(?=\/|$)/g,'/:id');
     unsuccessful.push({path,status,mimeType});
   }
   pending.get(m.id)?.(m);pending.delete(m.id);
 }
});
function call(method,params={},sessionId=sid){return new Promise((resolve,reject)=>{
 const timer=setTimeout(()=>reject(Error('timeout '+method)),15000);
 pending.set(++id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)});
 chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
})}
async function run(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);return r.result.value}
try{
for(let i=0;i<150;i++){
 if(worker.exitCode!==null)throw Error('Worker startup failed');
 if(await fetch(base+'/api/v1/account/session').then(r=>r.ok,()=>false))break;
 await sleep(100);
}
await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
const {targetId}=await call('Target.createTarget',{url:'about:blank'});
sid=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId;
await call('Network.enable');
await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await call('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.hash==='#top'){const fetchSession=window.fetch;window.fetch=(path,...args)=>String(path).endsWith('/account/session')?new Promise(()=>{}):fetchSession(path,...args)}`});
await call('Page.navigate',{url:base+'/#top'});
await sleep(1000);
const setup=`window.el=s=>document.querySelector(s); window.press=t=>[...document.querySelectorAll('button,summary')].find(b=>b.textContent.trim()===t)?.click();window.fill=(s,v)=>{const e=el(s);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}))}`;
await run(setup);
const user='br'+Date.now(),pw=crypto.randomUUID();
const step=async (expr,condition)=>{await run(expr);for(let i=0;i<100;i++){await sleep(100);if(await run(condition))return}throw Error(condition)};
await step('0', "el('h1')?.textContent.includes('Less ambiguity')");
await step("el('.public-nav a[aria-label=\"BriefReady home\"]').click()", "location.hash==='#/' && !!el('.landing')");
await step("location.hash='#unknown'", "!!el('.landing')");
await call('Page.navigate',{url:base+'/?workspace=1#/library'});
await step('0',"!!document.querySelector('.access-switch')");
await run(setup);
await step("el('.demo-box a').click()", "location.hash==='#sample' && document.activeElement.id==='sample'");
await step("location.hash='#/library'", "!!el('.access-switch')");
await step("press('Use demo account')", "document.body.innerText.includes('Ceramics storefront demo') && location.hash.endsWith('/analysis')");
const demoChecks = await run(`(async()=>{
  const projects=await (await fetch('/api/v1/account/projects')).json();
  const csrf=(await (await fetch('/api/v1/account/csrf')).json()).token;
  const write=await fetch('/api/projects',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({source:'Do not create this project.'})});
  const sessions=await fetch('/api/v1/account/sessions');
  return [projects.length,projects[0]?.name,write.status,(await write.json()).code,sessions.status]
})()`);
assert.deepEqual(demoChecks,[1,'Ceramics storefront demo',403,'demo_read_only',403]);
await step("press('GitHub & Jira')", "!!el('[data-provider=github]') && !!el('[data-provider=jira]')");
assert.equal(await run("[...document.querySelectorAll('.delivery-provider button')].every(button=>button.disabled)"),true);
await step("press('Sign out')", "!!el('.access-switch')");
console.log('Seeded demo project and read-only account restrictions passed');
await step("press('Create account')","document.body.innerText.includes('Register')");
await step(`fill('[name=handle]','${user}');fill('[name=password]','${pw}');press('Register')`,"!!el('.account-security')");
await call('Emulation.setDeviceMetricsOverride',{width:1920,height:900,deviceScaleFactor:1,mobile:false});
await step('0', "Math.abs(el('.workspace-main > .rl-paper').getBoundingClientRect().width-el('.app-body').getBoundingClientRect().width)<2 && document.scrollingElement.scrollWidth<=innerWidth");
await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
await step('0', "document.documentElement.dataset.motion==='on'");
await step("el('.top-actions .motion-setting').click()", "document.documentElement.dataset.motion==='off'");
await step("el('.top-actions .motion-setting').click()", "document.documentElement.dataset.motion==='on'");
console.log('public demo, home anchors, registration, full-width glow and motion preference passed');
await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
await step('0',"el('#br-rail').inert");
await step("el('.mobile-menu').click()","!el('#br-rail').inert && el('.app-body').inert && document.activeElement===el('.br-rail-close')");
await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
await step('0',"el('#br-rail').inert && !el('.app-body').inert && document.activeElement===el('.mobile-menu')");
await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
console.log('mobile drawer focus passed');
const upload=await run(`(async()=>{
  const csrf=(await (await fetch('/api/v1/account/csrf')).json()).token;
  const response=await fetch('/api/projects',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({name:'Browser test',source:'A mobile landing page.'})});
  const p=await response.json();
  window.testProject=p.token;
  const send=token=>fetch('/api/v1/projects/'+p.token+'/sources?filename=brief.txt',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-CSRF-Token':token},body:'Browser fixture'}).then(r=>r.status);
  const statuses=[response.status,await send('bad'),await send(csrf)];
  const artifact=await fetch('/api/v1/projects/'+p.token+'/studio/artifacts',{method:'POST',
    headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
    body:JSON.stringify({kind:'Requirements specification',title:'Recovery artifact',requirements:[p.rows[0].id]})});
  return [...statuses,artifact.status]
})()`);
assert.deepEqual(upload,[200,403,201,200]);
console.log('browser raw upload CSRF passed');
if(process.env.BRIEFREADY_AURORA_SCREENSHOTS){
 const out=resolve(process.env.BRIEFREADY_AURORA_SCREENSHOTS);
 mkdirSync(out,{recursive:true});
 const screenshot=async name=>{
   const {data}=await call('Page.captureScreenshot',{format:'png'});
   writeFileSync(resolve(out,name+'.png'),Buffer.from(data,'base64'));
 };
 const routeList=[
   ['library','Your workspace.'],['new','What are we building?'],['analysis','Evidence explorer'],
   ['sources','Source library'],['intelligence','Intelligence'],['assistant','Project assistant'],
   ['clarify','Clarification'],['scope','Scope decisions'],['planning','Deliverables'],
   ['acceptance','Acceptance'],['brief','Compiled brief'],['history','Project history'],
   ['workbench','Project workbench'],
 ];
 for(const theme of ['light','dark']){
   await step("location.hash='#/library'","!!el('.top-actions .icon-btn[aria-label^=Use]')");
   await call('Emulation.setEmulatedMedia',{features:[
     {name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'},
   ]});
   await step('0', "document.documentElement.dataset.motion==='off'");
   await step(`if (document.documentElement.dataset.theme!==${JSON.stringify(theme)}) el('.top-actions .icon-btn[aria-label^=Use]').click()`,`document.documentElement.dataset.theme===${JSON.stringify(theme)}`);
   for(const [width,height] of [[1440,900],[1280,720],[1024,768],[390,844],[320,844]]){
     await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
     await step("location.hash='#/'","!!el('.landing')");
     await run('scrollTo(0,0)');
     assert.equal(await run('document.scrollingElement.scrollWidth <= innerWidth + 1'),true,`landing overflow at ${width} ${theme}`);
     await screenshot(`landing-${theme}-${width}`);
     if(width!==1440&&width!==390)continue;
     for(const [route,title] of routeList){
       const prefix=['new','library'].includes(route)?'':await run('window.testProject');
       await step(`location.hash=${JSON.stringify('#'+prefix+'/'+route)}`,`el('.workspace-main h1')?.textContent===${JSON.stringify(title)}`);
       await run('scrollTo(0,0)');
       await sleep(150);
       assert.equal(await run('document.scrollingElement.scrollWidth <= innerWidth + 1'),true,`${route} overflow at ${width} ${theme}`);
       await screenshot(`${route}-${theme}-${width}`);
     }
   }
 }
 await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await step("location.hash='#/library'","!!el('.project-index')");
 console.log('Aurora desktop and mobile route captures complete');
}
await step("press('Security settings')","document.body.innerText.includes('This device')");
await step(`fill('.account-security [name=password]','${pw}');press('Issue new recovery codes')`,"!!el('.account-security pre')");
const code=await run("el('.account-security pre').textContent.split('\\n')[0]");
console.log('session list and recovery issuance passed');
await step("press('Hide codes');el('dialog.account-security').close();press('Organization settings');press('Download workspace backup')","!!el('.backup-reauth')");
await step(`fill('.backup-reauth input','${pw}incorrect')`,"!el('.backup-reauth button').disabled");
await step("press('Start backup')","document.body.innerText.includes('Password confirmation failed') && !el('.backup-reauth input').value");
await run(`window.realFetch=window.fetch;
window.fetch=async (...args)=>{
 const response=await realFetch(...args);
 if(!String(args[0]).includes('/entries?cursor='))return response;
 window.fetch=realFetch;
 return Response.json({...await response.json(),sha256:'0'.repeat(64)});
}`);
await step(`fill('.backup-reauth input','${pw}')`,"!el('.backup-reauth button').disabled");
await step("press('Start backup')","document.body.innerText.includes('Backup page checksum verification failed')");
assert.equal(readdirSync(dir).some(f=>f.endsWith('jsonl')),false);
console.log('wrong password and corrupted download rejected');
await step(`fill('.backup-reauth input','${pw}')`,"!el('.backup-reauth button').disabled");
await run("press('Start backup')");
for(let n=0;n<150&&!readdirSync(dir).some(f=>f.endsWith('jsonl'));n++)await sleep(100);
const file=readdirSync(dir).find(f=>f.endsWith('jsonl'));if(!file)throw Error('missing download');console.log('backup passed',dir+'/'+file);
await run("window.personal=el('.org-switch select').value");
await step("press('Create organization')","!!el('dialog[open] input[name=response]')");
await step("el('dialog[open] input').value='Browser Team';el('dialog[open] form').requestSubmit()","el('.org-switch select').selectedOptions[0].text.includes('Browser Team')");
const ownerSession=sid;
 sid=undefined;const context=await call('Target.createBrowserContext');
const guest=await call('Target.createTarget',{url:'about:blank',browserContextId:context.browserContextId});
sid=(await call('Target.attachToTarget',{targetId:guest.targetId,flatten:true})).sessionId;
await call('Page.navigate',{url:base+'/#/library'});
await step('true',"!!document.querySelector('.access-switch')");
await run(setup);
await step("press('Create account')","document.body.innerText.includes('Register')");
await step(`fill('[name=handle]','${user}guest');fill('[name=password]','${pw}');press('Register')`,"!!el('.org-switch select')");
const guestSession=sid;
sid=ownerSession;
const team=await run("el('.org-switch select').value");
await step("press('Invite member')","!!el('dialog[open] input[name=response]')");
await step(`el('dialog[open] input').value='${user}guest';el('dialog[open] form').requestSubmit()`,"!!el('dialog[open] select')");
await step("el('dialog[open] form').requestSubmit()","el('dialog[open] h2')?.textContent==='Invitation created'");
const invite=await run("el('dialog[open] .dialog-message').textContent.trim().split(String.fromCharCode(10)).pop()");
await run("el('dialog[open] form').requestSubmit()");
sid=guestSession;
await step("press('Organization settings');press('Members and recent audit');press('Join an organization')","!!el('.organization-panel input[autocomplete=off]')");
await step(`fill('.organization-panel input[autocomplete=off]',${JSON.stringify(invite)})`,"[...document.querySelectorAll('button')].some(b=>b.innerText==='Accept organization invitation'&&!b.disabled)");
await step("press('Accept organization invitation')",`el('.org-switch select').value==='${team}'`);
assert.equal(await run("document.body.innerText.includes('Download workspace backup')"),false);
sid=ownerSession;
await call('Page.reload');
await step('true',"!window.press && !!document.querySelector('.org-switch select option:nth-child(2)')");
await run(setup);
await step(`el('.org-switch select').value='${team}';el('.org-switch select').dispatchEvent(new Event('change',{bubbles:true}));press('Organization settings');press('Members and recent audit')`,`!!el('[aria-label="Role for ${user}guest"]')`);
await step(`window.role=el('[aria-label="Role for ${user}guest"]');role.value='Admin';role.dispatchEvent(new Event('change',{bubbles:true}))`,"!!el('dialog[open]')");
await step("el('dialog[open] form').requestSubmit()",`document.body.innerText.includes('${user}guest · Admin')`);
await step("role.closest('li').querySelector('button').click()","!!el('dialog[open]')");
await step("el('dialog[open] form').requestSubmit()",`!el('[aria-label="Role for ${user}guest"]')`);
sid=guestSession;
assert.equal(await run(`fetch('/api/v1/organizations/${team}/members').then(r=>r.status)`),404);
sid=ownerSession;
await run("window.personal=[...el('.org-switch select').options].find(o=>o.value!==el('.org-switch select').value).value");
console.log('invitation, role change and revocation passed');
await step("el('.org-switch select').value=personal;el('.org-switch select').dispatchEvent(new Event('change',{bubbles:true}))","el('.org-switch select').value===personal && !!el('.org-switch select option:nth-child(2)')");
console.log('organization creation and switch passed');
await step("press('Sign out')","!!document.querySelector('.account-recovery')");
await run(setup);
await step(`press('Reset with a recovery code');fill('.account-recovery [name=handle]','${user}');fill('.account-recovery [name=code]','${code}');fill('.account-recovery [name=new_password]','${pw}x');press('Reset password')`,"document.body.innerText.includes('Otherwise no change')");
await step(`fill('[name=handle]','${user}');fill('[name=password]','${pw}x');press('Sign in')`,"!!el('.account-security')");
console.log('sign-out, recovery and new sign-in passed');
const replay=await run(`fetch('/api/v1/account/recovery/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({handle:'${user}',code:'${code}',new_password:'${pw}bad'})}).then(()=>fetch('/api/v1/account/csrf')).then(r=>r.status)`);
assert.equal(replay,200);
await stop(worker);
// Simulate loss by moving to a separate freshly migrated D1, retaining only
// the operator identity, session and its personal workspace for reauthentication.
const archive=dir+'/'+file;
const manifest=JSON.parse(readFileSync(archive,'utf8').split('\n')[0]).manifest;
const dest=dir+'/replacement';
execFileSync(process.execPath,[wrangler,'d1','migrations','apply','test-db',...local.slice(0,-1),dest],{env,cwd:dir,stdio:['ignore','ignore','inherit']});
execFileSync('python3',['-B','-c',`
import sqlite3,sys,pathlib
def database(path):
 return next(p for p in pathlib.Path(path,'v3/d1/miniflare-D1DatabaseObject').glob('*.sqlite') if p.name!='metadata.sqlite')
db=sqlite3.connect(database(sys.argv[2]))
db.execute('ATTACH DATABASE ? AS original',(str(database(sys.argv[1])),))
for table in ('users','sessions','organizations','organization_members'):
 db.execute(f'INSERT INTO main.{table} SELECT * FROM original.{table}')
db.commit()
`,dir,dest]);
const fixtureSQL=(sql)=>execFileSync('python3',['-B','-c',`
import sqlite3,sys,pathlib
db=sqlite3.connect(next(p for p in pathlib.Path(sys.argv[1],'v3/d1/miniflare-D1DatabaseObject').glob('*.sqlite') if p.name!='metadata.sqlite'))
print(db.execute(sys.argv[2]).fetchall())
db.commit()
`,dest,sql],{encoding:'utf8'}).trim();
const loss=Date.now();
consoleProcess=spawn('python3',['-B','scripts/local_restore.py','--archive',archive,'--persist-to',dest,'--owner-handle',user],{stdio:['ignore','pipe','inherit']});
const [address]=await Promise.race([once(consoleProcess.stdout,'data'),once(consoleProcess,'exit').then(()=>{throw Error('console startup failed')})]);
await call('Page.navigate',{url:address.toString().trim()});
await step('true',"document.querySelector('form input[name=confirm]')!==null");
const confirm=async(label,next)=>{await run(setup);await step(`el('[name=confirm]').click();fill('[name=password]','${pw}x');press('${label}')`,`document.body.innerText.includes('${next}')`)};
await run(setup);
await step(`el('[name=confirm]').click();fill('[name=password]','${pw}incorrect');press('Stage workspace')`,"!!el('[role=alert]')");
assert.equal(fixtureSQL("SELECT count(*) FROM organizations WHERE archived_at IS NOT NULL"),'[(0,)]');
await confirm('Stage workspace','Review staged workspace');
await run('window.beforeRefresh=true');
await call('Page.reload');
await step('true',"!window.beforeRefresh && document.body.innerText.includes('Review staged workspace')");
const pending=await run("fetch('/status',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.json())");
const activate=()=>run(`fetch('/activate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...${JSON.stringify(pending)},password:'${pw}x',confirm:true})}).then(r=>r.status)`);
fixtureSQL("UPDATE organization_members SET role='Member' WHERE user_id=(SELECT id FROM users WHERE handle='"+user+"') AND organization_id LIKE 'personal:%'");
assert.equal(await activate(),403);
assert.equal(fixtureSQL("SELECT count(*) FROM organizations WHERE archived_at IS NOT NULL"),'[(1,)]');
fixtureSQL("UPDATE organization_members SET role='Owner' WHERE user_id=(SELECT id FROM users WHERE handle='"+user+"') AND organization_id LIKE 'personal:%'");
await confirm('Activate workspace','Workspace activated');
assert.equal(await activate(),409);
console.log('restored counts',manifest.tableCounts,fixtureSQL("SELECT (SELECT count(*) FROM source_segments),(SELECT count(*) FROM work_versions),(SELECT count(*) FROM projects WHERE ai=0)"));
console.log('artifact basis links',fixtureSQL("SELECT json_extract(v.body,'$.basis.source_versions[0][0]')=s.id,json_extract(v.body,'$.basis.source_versions[0][1]')=sv.id FROM work_versions v JOIN work_items w ON v.item=w.id JOIN sources s ON s.project=w.project JOIN source_versions sv ON sv.source=s.id"));
assert.equal(fixtureSQL("PRAGMA foreign_key_check"),'[]');
assert.equal(fixtureSQL("SELECT count(*) FROM source_segments"),'[(1,)]');
assert.equal(fixtureSQL("SELECT count(*) FROM work_versions v JOIN work_items w ON v.item=w.id JOIN sources s ON s.project=w.project JOIN source_versions sv ON sv.source=s.id WHERE json_extract(v.body,'$.basis.source_versions[0][0]')=s.id AND json_extract(v.body,'$.basis.source_versions[0][1]')=sv.id"),'[(1,)]');
assert.equal(fixtureSQL("SELECT count(*) FROM projects WHERE ai=0"),'[(1,)]');
fixtureSQL('DELETE FROM sessions');
assert.equal(await activate(),403);
console.log('verified recovery', {records:manifest.entryCount,bytes:manifest.totalBytes,rpoMs:loss-Date.parse(manifest.createdAt),rtoMs:Date.now()-loss});

}catch(e){console.error(e.stack,await run("document.querySelector('[role=alert]')?.innerText || document.querySelector('h1')?.innerText").catch(()=>''));console.error('Recent HTTP errors',unsuccessful.slice(-12));process.exitCode=1}
finally{
 sid=undefined;
 await call('Browser.close').catch(()=>chrome.kill());
 await stop(worker);await stop(consoleProcess);await stop(chrome);
 rmSync(dir,{recursive:true,force:true,maxRetries:5});
}
