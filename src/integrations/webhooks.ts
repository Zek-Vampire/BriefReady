import { Env } from '../types';
import { bounded, check, numeric, Connection, configured } from './contracts';
import { history, version } from './service';
import { atomicMutation,MutationPrecondition } from '../mutations';
import { sha256Hex } from '../crypto';

const ignored={received:true,ignored:true}
export const activeWorkspace=`SELECT 1 FROM projects p JOIN organizations o ON p.organization_id=o.id
WHERE p.token=? AND o.id=? AND o.archived_at IS NULL AND o.kind<>'quarantine'`
export function parseNotification(raw:Uint8Array){
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw))}
 catch{check(false,'Malformed event.',400)}
}
export async function enqueueSyncNotification(e:Env,c:Connection,delivery:string,digest:string,
 issue:{id:string;number?:string}|null,extra:MutationPrecondition[]=[]){
 const db=e.DB
 const receipt=()=>db.prepare('SELECT digest FROM delivery_receipts WHERE connection_id=? AND (delivery=? OR digest=?) ORDER BY delivery=? DESC LIMIT 1').bind(c.id,delivery,digest,delivery).first<{digest:string}>()
 const existing=await receipt()
 if(existing){check(existing.digest===digest,'Conflicting delivery.',409);return true}
 const link=issue?await db.prepare("SELECT * FROM delivery_links WHERE connection_id=? AND project=? AND external_id=? AND state='linked'").bind(c.id,c.project,issue.id).first<any>():null
 if(issue&&!link)return false
 if(issue?.number)check(issue.number===link.external_key,'Issue identity changed.',409)
 if(issue)extra.push({sql:`SELECT 1 FROM delivery_links l JOIN delivery_jobs j USING(operation_id)
 WHERE l.connection_id=? AND l.operation_id=? AND l.external_id=? AND l.external_key=? AND l.project=? AND l.state='linked'
 AND j.kind='sync' AND j.state IN ('sending','linked','queued','retryable','failed')`,values:[c.id,link.operation_id,issue.id,link.external_key,c.project]})
 const g=version(c)
 try{
 await atomicMutation(db,g.sql,g.values,[
 db.prepare('DELETE FROM delivery_receipts WHERE rowid IN (SELECT rowid FROM delivery_receipts WHERE received<unixepoch()-604800 ORDER BY received LIMIT 50)'),
 db.prepare('INSERT INTO delivery_receipts VALUES(?,?,?,unixepoch())').bind(c.id,delivery,digest),
 issue?db.prepare("UPDATE delivery_jobs SET state=CASE WHEN state='sending' THEN state ELSE 'queued' END,dirty=1 WHERE operation_id=? AND kind='sync'").bind(link.operation_id):
 db.prepare("UPDATE delivery_connections SET state='paused',version=version+1,updated=unixepoch() WHERE id=?").bind(c.id),
 ...history(e,c,null,issue?'integration.webhook':'integration.paused',link)
 ],[{sql:activeWorkspace,values:[c.project,c.organization_id]},
 {sql:'SELECT 1 WHERE (SELECT count(*) FROM delivery_receipts WHERE received>=unixepoch()-604800)<10000',values:[]},...extra])
 }catch(error){
 const raced=await receipt()
 if(!raced)throw error
 check(raced.digest===digest,'Conflicting delivery.',409)
 }
 return true
}

export async function githubWebhook(e:Env,r:Request){
 check(configured(e,'github'),'GitHub disabled.',503)
 const raw=await bounded(r.body)
 const h=r.headers,signature=h.get('X-Hub-Signature-256')||''
 check(/^sha256=[0-9a-f]{64}$/i.test(signature),'Invalid signature.',401)
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(e.GH_WEBHOOK_SECRET!),{name:'HMAC',hash:'SHA-256'},false,['verify'])
 check(await crypto.subtle.verify('HMAC',key,Uint8Array.from(signature.slice(7).match(/../g)!,x=>parseInt(x,16)),raw),'Invalid signature.',401)
 const delivery=h.get('X-GitHub-Delivery')||'',event=h.get('X-GitHub-Event')||''
 check(/^[\w-]{1,100}$/.test(delivery)&&/^[\w-]{1,80}$/.test(event))
 if(!['issues','installation','installation_repositories'].includes(event))return ignored
 const b=parseNotification(raw)
 check(typeof b?.action==='string'&&b.action.length>0)
 const installation=numeric(b.installation?.id)
 let ids:string[]|null=null,issue=null
 if(event==='issues'){
 ids=[numeric(b.repository?.id)]
 issue={id:numeric(b.issue?.id),number:numeric(b.issue?.number)}
 if(b.issue.pull_request||!['opened','edited','closed','reopened','deleted','transferred'].includes(b.action))return ignored
 }else if(event==='installation_repositories'){
 if(b.action!=='removed')return ignored
 check(Array.isArray(b.repositories_removed))
 ids=b.repositories_removed.map((x:any)=>numeric(x?.id))
 }else{
 if(!['deleted','suspend','new_permissions_accepted'].includes(b.action))return ignored
 check(!b.issue&&!b.repositories_removed)
 }
 const rows=await e.DB.prepare("SELECT * FROM delivery_connections WHERE provider='github' AND installation=? AND state='active' ORDER BY id LIMIT 21").bind(installation).all<Connection>()
 check(rows.results.length<=20,'Installation exceeds local processing cap.',503)
 const digest=await sha256Hex(new TextDecoder().decode(raw))
 let accepted=false
 for(const c of rows.results){
 if(ids&&!ids.includes(c.destination_id))continue
 if(await enqueueSyncNotification(e,c,delivery,digest,issue))accepted=true
 }
 return accepted?{received:true}:ignored
}
