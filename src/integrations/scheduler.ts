import {Env} from '../types'
import {uid} from '../crypto'
import {atomicMutation,MutationPreconditionError} from '../mutations'
import {Actor,delegation,history,permission,syncOnly,version} from './service'
import {Connection,Transport,check,configured} from './contracts'
import {manageHook} from './registration'
import {jiraProfile} from './jira-profile'
import {HttpError} from '../services'

export async function grantSync(e:Env,c:Connection,a:Actor,enabled:boolean){
 check(typeof enabled==='boolean')
 const auth=permission(c.project,a,'manage')
 await atomicMutation(e.DB,auth.sql,auth.values,[
 e.DB.prepare(`INSERT INTO delivery_grants(connection_id,grantor,security_version,connection_version,generation,enabled)
 SELECT ?,id,security_version,?,?,? FROM users WHERE id=?
 ON CONFLICT(connection_id) DO UPDATE SET grantor=excluded.grantor,security_version=excluded.security_version,
 connection_version=excluded.connection_version,generation=excluded.generation,enabled=excluded.enabled`).bind(c.id,c.version,uid(),Number(enabled),a.userId),
 ...history(e,c,a.userId,'integration.delegation',{external_status:enabled?'enabled':'disabled'})
 ],[version(c)])
 return {enabled}
}
type Due=Connection&{operation_id:string;grant_generation:string}
const budget=`(SELECT count(*) FROM delivery_events WHERE action='integration.sending' AND at>unixepoch()-86400)<400
AND (SELECT count(*) FROM delivery_events v JOIN delivery_connections x ON x.id=v.connection_id
 WHERE v.action='integration.sending' AND v.at>unixepoch()-86400 AND x.project=c.project)<40`
export async function processOneDueSync(e:Env,time:number,send:Transport=(u,i)=>fetch(u,i)){
 if(e.DELIVERY_AUTOSYNC_ENABLED!=='1')return 'disabled'
 // Reserve one of every twelve five-minute slots for a verified expiring registration.
 // Empty renewal slots can still serve reads. No issue write is exposed here.
 try{
 if(jiraProfile()&&configured(e,'jira')&&Math.floor(time/300000)%12===0){
 const c=await e.DB.prepare(`SELECT c.* FROM delivery_hooks h JOIN delivery_authorized c ON c.id=h.connection_id
 WHERE h.state='active' AND h.connection_version=c.version AND h.expires BETWEEN unixepoch()+1 AND unixepoch()+432000
 AND h.lease=0 AND ${budget} ORDER BY h.expires,c.id LIMIT 1`).first<Due>()
 if(c){
 await manageHook(e,c,null,delegation(c,c.grant_generation),'renew',send)
 return 'renew'
 }
 }
 const c=await e.DB.prepare(`SELECT c.*,j.operation_id FROM delivery_jobs j INDEXED BY delivery_sync_due
 JOIN delivery_links l ON l.operation_id=j.operation_id
 JOIN delivery_authorized c ON c.id=l.connection_id AND c.project=l.project
 WHERE j.kind='sync' AND j.state IN ('queued','retryable','sending','linked') AND j.due<=unixepoch()
 AND (j.state!='sending' OR j.lease<=unixepoch()) AND j.attempt<3
 AND (j.state!='linked' OR l.verified<=unixepoch()-21600)
 AND l.state='linked' AND l.external_id IS NOT NULL AND c.provider IN (?,?) AND ${budget}
 ORDER BY j.due,j.operation_id LIMIT 1`).bind(configured(e,'github')?'github':'',configured(e,'jira')?'jira':'').first<Due>()
 if(!c)return 'idle'
 await syncOnly(e,c,{kind:'service',generation:c.grant_generation},c.operation_id,send)
 return 'sync'
 }catch(err){
 if(err instanceof HttpError||err instanceof MutationPreconditionError)return 'deferred'
 throw new Error('Delivery storage unavailable.')
 }
}
