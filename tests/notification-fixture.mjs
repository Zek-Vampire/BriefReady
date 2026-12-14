import { SignJWT } from 'jose'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
export function jiraFixture(){
 let inventory=[],registrations=0
 return {get count(){return registrations},async respond(r,mode,hold){
 const json=Response.json.bind(Response)
 if(mode==='private')return new Response('',{status:403})
 if(mode==='hookRate')return new Response('',{status:429})
 if(r.method==='GET')return json({isLast:true,values:mode==='cap'?Array.from({length:5},(_,i)=>({id:i+1})):inventory.map(x=>mode==='mismatch'?{...x,url:x.url+'x'}:x)})
 const b=await r.json()
 if(r.method==='POST'){
 registrations++
 const item={...b.webhooks[0],url:b.url,id:70+registrations,expirationDate:new Date(Date.now()+29*86400000).toISOString()}
 inventory.push(item)
 if(mode==='lostHook')return new Response('',{status:504})
 return json({webhookRegistrationResult:[{createdWebhookId:item.id}]})
 }
 const id=b.webhookIds[0]
 if(r.method==='PUT'){
 await hold('renew')
 const x=inventory.find(x=>x.id===id)
 x.expirationDate=new Date(Date.now()+30*86400000).toISOString()
 return json({expirationDate:mode==='wrongExpiry'?new Date().toISOString():x.expirationDate})
 }
 inventory=inventory.filter(x=>x.id!==id)
 return new Response(null,{status:204})
 }}
}
export async function notifications({mf,origin,site,run,get,jira,post,password,fixture,mode}){
 const manage=(action,code)=>post('hook',{...jira,password,action},code)
 const current=()=>get('SELECT * FROM delivery_hooks WHERE connection_id=?',jira.connection)
 await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
 await run('UPDATE delivery_credentials SET webhook_scope=0')
 await manage('enable',409)
 await run('UPDATE delivery_credentials SET webhook_scope=1')
 await run("CREATE TRIGGER reject_hook BEFORE UPDATE OF state ON delivery_hooks WHEN NEW.state='active' BEGIN SELECT RAISE(ABORT,'fixture'); END")
 await manage('enable',503)
 assert.equal((await current()).state,'uncertain')
 await run('DROP TRIGGER reject_hook')
 await manage('enable',409)
 mode('mismatch');await manage('inspect',409);mode('')
 await manage('inspect')
 assert.equal(fixture.count,1)
 mode('wrongExpiry');await manage('renew',409);mode('')
 await manage('inspect')
 const old=await current()
 await manage('renew')
 assert.ok((await current()).expires>=old.expires)
 assert.equal(old.site,site)
 assert.equal(old.destination,'42')
 const event={webhookEvent:'jira:issue_updated',matchedWebhookIds:[+old.registration],issue:{id:'99',fields:{project:{id:'42'}}}}
 const key='fixture-only-HMAC-signing-key-32-bytes'
 const receive=async(data=event,options={})=>{
 const raw=typeof data==='string'?data:JSON.stringify(data)
 const jwt=await new SignJWT({site,registration:old.registration,route:old.routing,digest:createHash('sha256').update(raw).digest('hex'),...options.claims})
 .setProtectedHeader({alg:options.alg||'HS256'}).setIssuer(options.issuer||'test-signer').setAudience('test-receiver').setIssuedAt().setExpirationTime(options.exp||'1m').setJti(options.delivery||'jira-delivery').sign(new TextEncoder().encode(options.key||key))
 const response=await mf.dispatchFetch(origin+'/api/integrations/webhooks/jira?route='+(options.route??old.routing),{method:'POST',headers:{Authorization:'Bearer '+(options.token||jwt)},body:raw})
 return response.status
 }
 for(const option of [{issuer:'wrong'},{key:key+'x'},{exp:1},{token:'broken'},{token:'x'.repeat(8200)},{alg:'HS384'}])assert.equal(await receive(event,option),401)
 for(const option of [{route:''},{claims:{site:crypto.randomUUID()}},{claims:{registration:'123'}}])assert.equal(await receive(event,option),403)
 assert.equal(await receive('invalid'),400)
 assert.equal(await receive({...event,matchedWebhookIds:[71,72]}),403)
 assert.equal(await receive({...event,matchedWebhookIds:[123]}),403)
 assert.equal(await receive({...event,issue:{id:'99',fields:{project:{id:'43'}}}}),403)
 assert.equal(await receive({webhookEvent:'unrelated'}),200)
 await run('UPDATE delivery_hooks SET expires=1')
 assert.equal(await receive(),403)
 await run('UPDATE delivery_hooks SET expires=?',old.expires)
 assert.equal(await receive(),200)
 assert.equal(await receive(),200)
 assert.equal(await receive({...event,webhookEvent:'jira:issue_deleted'}),409)
 assert.equal((await get("SELECT count(*) n FROM delivery_receipts WHERE connection_id=?",jira.connection)).n,1)
 assert.equal((await get("SELECT j.state FROM delivery_jobs j JOIN delivery_links l USING(operation_id) WHERE l.connection_id=?",jira.connection)).state,'queued')
 await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
 mode('hookRate');await manage('disable',429)
 assert.equal((await current()).state,'removal_pending')
 assert.equal(await receive(),403)
 mode('');await manage('disable')
 for(const [scenario,status] of [['cap',409],['private',503],['hookRate',429]]){
 mode(scenario);await manage('enable',status)
 assert.equal((await current()).state,'disabled')
 }
 mode('lostHook');await manage('enable',503)
 mode('');await manage('enable',409)
 await manage('inspect')
 assert.equal(fixture.count,2)
 await run("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'delivery:%'")
 return {manage,receive}
}
