import {Env} from '../types'
import {uid,nowUnix,sha256Hex} from '../crypto'
import {atomicMutation,MutationPrecondition} from '../mutations'
import {bounded,check,Connection,numeric,Transport,configured,RemoteError} from './contracts'
import {history,version,quota} from './service'
import {jiraToken,JiraWebhookAdmin} from './jira'
import {jiraProfile,JiraIdentity} from './jira-profile'
import {enqueueSyncNotification,parseNotification} from './webhooks'

const ready="SELECT 1 FROM delivery_credentials WHERE connection_id=? AND webhook_scope=1"
export async function manageHook(e:Env,c:Connection,actor:string|null,authority:MutationPrecondition,action:string,send:Transport){
 check(c.provider==='jira'&&['enable','inspect','renew','disable'].includes(action))
 check(jiraProfile(),'Jira notifications unavailable. Use manual sync.',503)
 const db=e.DB,scope={sql:ready,values:[c.id]}
 check(await db.prepare(ready).bind(c.id).first(),'Reconnect with Jira webhook access.',409)
 const old=await db.prepare('SELECT * FROM delivery_hooks WHERE connection_id=?').bind(c.id).first<any>()
 const enable=action==='enable',disable=action==='disable',renew=action==='renew'
 if(enable)check(!old||old.state==='disabled','Inspect or remove the existing registration first.',409)
 else check(old&&old.state!=='disabled'&&(!renew||old.state==='active'&&old.expires>nowUnix()),'No eligible registration.',409)
 check(!old||old.lease<=nowUnix()||disable,'Webhook change in progress.',409)
 const route=enable?uid():old.routing,generation=uid(),pending=disable||old?.state==='removal_pending'
 const callback=e.DELIVERY_ORIGIN+'/api/integrations/webhooks/jira?route='+route
 check(enable||old.callback===callback&&old.site===c.external_site&&old.destination===c.destination_id,'Registration identity changed.',409)
 const prior=old?{sql:'SELECT 1 FROM delivery_hooks WHERE connection_id=? AND generation=? AND state=?',values:[c.id,old.generation,old.state]}:{sql:'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM delivery_hooks WHERE connection_id=?)',values:[c.id]}
 const guards:MutationPrecondition[]=[version(c),scope]
 if(enable)guards.push({sql:"SELECT 1 WHERE (SELECT count(*) FROM delivery_hooks WHERE site=? AND state<>'disabled')<5",values:[c.external_site]})
 if(!actor){check(renew,'Service renewal only.',403);guards.push(quota(c,null,'integration.sending',40))}
 const state=pending?'removal_pending':'registering'
 await atomicMutation(db,authority.sql,authority.values,[
 db.prepare(`INSERT INTO delivery_hooks(connection_id,generation,routing,callback,registration,expires,site,destination,connection_version,state,lease) VALUES(?,?,?,?,?,?,?,?,?,?,unixepoch()+90)
 ON CONFLICT(connection_id) DO UPDATE SET generation=excluded.generation,routing=excluded.routing,callback=excluded.callback,registration=excluded.registration,expires=excluded.expires,connection_version=excluded.connection_version,state=excluded.state,lease=excluded.lease`)
 .bind(c.id,generation,route,callback,enable?null:old.registration,enable?null:old.expires,c.external_site,c.destination_id,c.version,state),
 ...(actor?[]:history(e,c,null,'integration.sending')), ...history(e,c,actor,'integration.hook_change')],[...guards,prior])
 const lock={sql:'SELECT 1 FROM delivery_hooks WHERE connection_id=? AND generation=? AND state=? AND lease>unixepoch()',values:[c.id,generation,state]}
 let attempted=false
 let id=enable?null:old.registration
 try{
 const guarded:Transport=async(url,init)=>{
 await atomicMutation(db,authority.sql,authority.values,[],[version(c),scope,lock])
 return send(url,init)
 }
 const admin=new JiraWebhookAdmin(guarded,await jiraToken(e,c,guarded,[authority,lock]),c,e,route)
 let item
 if(enable){
 check((await admin.list()).length<5,'Jira webhook cap reached.',409)
 attempted=true
 item=await admin.register(value=>{id=value})
 }else{
 item=await admin.match(id)
 id=item.id
 if(renew){
 check(item.expires>Date.now(),'Registration expired.',409)
 const expires=await admin.renew(id)
 item=await admin.match(id)
 check(item.expires===expires,'Expiration mismatch.',409)
 }
 if(disable){
 await admin.remove(id)
 check(!(await admin.list()).some((x:any)=>x.id===id||x.url===callback),'Removal unverified.',409)
 }
 }
 const result=disable?'disabled':pending?'removal_pending':item.expires<=Date.now()?'expired':'active'
 await atomicMutation(db,authority.sql,authority.values,[
 db.prepare('UPDATE delivery_hooks SET state=?,registration=?,expires=?,lease=0 WHERE connection_id=?').bind(result,disable?null:item.id,disable?null:Math.floor(item.expires/1000),c.id),
 ...history(e,c,actor,'integration.hook_change')],[version(c),scope,lock])
 return {state:result}
 }catch(err){
 const failure=enable&&!attempted?'disabled':pending?'removal_pending':err instanceof RemoteError&&[401,403].includes(err.remote)?'reauth':'uncertain'
 await db.prepare('UPDATE delivery_hooks SET state=?,registration=coalesce(registration,?),lease=0 WHERE connection_id=? AND generation=? AND state=?').bind(failure,id,c.id,generation,state).run()
 throw err
 }
}
export async function receiveJira(e:Env,r:Request){
 const profile=jiraProfile()
 check(profile&&configured(e,'jira'),'Jira verification disabled. Use manual sync.',503)
 const header=r.headers.get('Authorization')||''
 check(header.length<=8192&&/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(header),'Invalid bearer.',401)
 const raw=await bounded(r.body)
 let identity:JiraIdentity
 try{identity=await profile.verify(header.slice(7),raw)}catch{check(false,'Invalid bearer.',401)}
 const routes=new URL(r.url).searchParams.getAll('route')
 check(routes.length===1&&/^[a-f0-9]{32}$/.test(routes[0])&&routes[0]===identity.route&&/^[\w-]{1,100}$/.test(identity.delivery),'Invalid routing.',403)
 const b=parseNotification(raw)
 check(typeof b?.webhookEvent==='string')
 const query=`SELECT c.*,h.generation FROM delivery_connections c JOIN delivery_hooks h ON h.connection_id=c.id
 WHERE c.provider='jira' AND c.state='active' AND h.state='active' AND h.connection_version=c.version AND h.expires>unixepoch()
 AND h.site=c.external_site AND h.destination=c.destination_id AND h.site=? AND h.registration=? AND h.routing=? AND h.callback=?`
 const args=[identity.site,numeric(identity.registration),identity.route,e.DELIVERY_ORIGIN+'/api/integrations/webhooks/jira?route='+identity.route]
 const c=await e.DB.prepare(query).bind(...args).first<Connection&{generation:string}>()
 check(c,'Unknown registration.',403)
 if(!['jira:issue_updated','jira:issue_deleted'].includes(b.webhookEvent))return {received:true,ignored:true}
 check(Array.isArray(b.matchedWebhookIds)&&b.matchedWebhookIds.length===1&&numeric(b.matchedWebhookIds[0])===identity.registration&&numeric(b.issue?.fields?.project?.id)===c.destination_id,'Ambiguous registration.',403)
 const digest=await sha256Hex(new TextDecoder().decode(raw))
 const accepted=await enqueueSyncNotification(e,c,identity.delivery,digest,{id:numeric(b.issue?.id)},[{sql:query+' AND h.generation=?',values:[...args,c.generation]}])
 return {received:true,ignored:!accepted}
}
