import { AppHono } from './types';
import { COOKIE } from './types';
import { requireAuth } from './services';
import { ACTIVE_SESSION_SQL } from './mutation-auth';
import { atomicMutation, MutationPreconditionError } from './mutations';
import { auditStatement } from './audit';
import { jsonObject, safeJson } from './util';
import { sha256Hex, uid, nowIso, nowUnix, verifyPassword } from './crypto';

const PAGE_ROWS = 40;
const PAGE_BYTES = 96 * 1024;
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_ROWS = 20_000;
const RUN_TTL = 30 * 60;
const DOCUMENT_FRAGMENT_CHARS = 32 * 1024;

type TableSpec = { name: string; pk: string[]; select: string; scope: string };
type BackupProgress = { previous_cursor?:string; entries: Array<{path:string;bytes:number;sha256:string;count:number}>; table_counts: Record<string,number>; total_bytes: number; total_count: number };

// This registry is the export boundary. Credentials, invitations, active
// leases, account state, and regenerable vector caches are intentionally absent.
const TABLES: TableSpec[] = [
  { name:'organizations', pk:['id'], select:`SELECT id,name,kind,created,archived_at FROM organizations`, scope:`id=?` },
  { name:'organization_members', pk:['organization_id','user_id'], select:`SELECT organization_id,user_id,role,created FROM organization_members`, scope:`organization_id=?` },
  { name:'workspace_restore_identity_intents', pk:['id'], select:`SELECT id,organization_id,project,source_user_id,source_kind,role,created FROM workspace_restore_identity_intents`, scope:`organization_id=?` },
  { name:'projects', pk:['token'], select:`SELECT token,name,type,source,0 AS ai,draft,revision,updated,organization_id,evidence_generation FROM projects`, scope:`organization_id=?` },
  { name:'members', pk:['project','user_id'], select:`SELECT project,user_id,role FROM members`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'entities', pk:['project','kind','id'], select:`SELECT project,kind,id,body FROM entities`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'events', pk:['id'], select:`SELECT id,project,label,at,before,after FROM events`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'snapshots', pk:['id'], select:`SELECT id,project,label,at,body FROM snapshots`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'sources', pk:['id'], select:`SELECT id,project,label,removed,current_version_id,created,updated FROM sources`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'source_versions', pk:['id'], select:`SELECT id,source,project,version,filename,ext,mime,size,sha256,stored_key,status,extraction_version,error_code,error_message,uploaded FROM source_versions`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'source_extractions', pk:['id'], select:`SELECT e.id,e.version,v.project,e.extractor,e.extractor_version,e.status,e.text,e.char_count,e.meta,e.warnings,e.created FROM source_extractions e JOIN source_versions v ON v.id=e.version`, scope:`v.project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'source_segments', pk:['id'], select:`SELECT s.id,v.project,s.extraction,s.ordinal,s.kind,s.text,s.start,s.end,s.locator FROM source_segments s JOIN source_extractions e ON e.id=s.extraction JOIN source_versions v ON v.id=e.version`, scope:`v.project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'source_events', pk:['id'], select:`SELECT id,project,source,version,label,detail,at FROM source_events`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'document_store', pk:['key'], select:`SELECT key,project,sha256,size,chunk_count,chunk_size,uploaded FROM document_store`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'document_chunks', pk:['key','chunk_index'], select:`SELECT c.key,c.chunk_index,c.data,d.project FROM document_chunks c JOIN document_store d ON d.key=c.key`, scope:`d.project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'work_items', pk:['id'], select:`SELECT id,project,kind,version,status,body,actor,at FROM work_items`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'work_versions', pk:['item','version'], select:`SELECT v.item,v.version,v.body,v.status,v.actor,v.at,w.project FROM work_versions v JOIN work_items w ON w.id=v.item`, scope:`w.project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'activity', pk:['id'], select:`SELECT id,project,actor,action,target,at FROM activity`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'notices', pk:['id'], select:`SELECT id,project,recipient,message,target,is_read,at FROM notices`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'project_repairs', pk:['project','repair_key','version'], select:`SELECT project,repair_key,version,body,actor,at FROM project_repairs`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'analysis_runs', pk:['id'], select:`SELECT id,project,revision,engine_version,prompt_version,status,mode,stats,error,started,finished FROM analysis_runs`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'findings', pk:['id'], select:`SELECT id,project,run_id,kind,fingerprint,severity,score,status,requirement,data,evidence,created,updated FROM findings`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'semantic_runs', pk:['run_id'], select:`SELECT run_id,project,revision,basis_hash,statements,stage,embedding_cursor,candidate_cursor,candidate_count,classified_count,omitted_count,warnings,error,created,updated,embedding_model,preprocessing,classifier_model,prompt_version,candidate_queue,evidence_generation FROM semantic_runs`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'semantic_pairs', pk:['run_id','pair_id'], select:`SELECT run_id,project,pair_id,left_id,right_id,reasons,similarity,relation,confidence,explanation,method,model,prompt_version,status,review_note,created,updated FROM semantic_pairs`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'semantic_pair_reviews', pk:['id'], select:`SELECT id,project,run_id,pair_id,actor,action,note,at FROM semantic_pair_reviews`, scope:`project IN (SELECT token FROM projects WHERE organization_id=?)` },
  { name:'delivery_restore_intents', pk:['id'], select:`SELECT id,organization_id,project,provider,external_site,destination_id,requirement_id,approved_hash,operation_id,external_id,external_key,external_status,verified,provenance,state FROM delivery_archive`, scope:`organization_id=?` },
  { name:'audit_events', pk:['at','id'], select:`SELECT id,organization_id,project,actor,action,resource_type,resource_id,outcome,request_id,detail,at FROM audit_events`, scope:`organization_id=? AND (project IS NULL OR project IN (SELECT token FROM projects WHERE organization_id=?))` },
];

function cookieFrom(c: any): string | undefined {
  const raw = c.req.header('Cookie') || '';
  const part = raw.split(';').map((x:string)=>x.trim()).find((x:string)=>x.startsWith(`${COOKIE}=`));
  return part?.slice(COOKIE.length+1);
}

function jsonError(status:number, detail:string): Response { return Response.json({detail},{status}); }

async function sign(secretHex:string, text:string):Promise<string> {
  const secret=Uint8Array.from(secretHex.match(/../g)??[],x=>parseInt(x,16));
  const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(text)));
  return [...sig].map(x=>x.toString(16).padStart(2,'0')).join('');
}

function encode64(text:string):string {
  const bytes=new TextEncoder().encode(text); let binary='';
  for(const byte of bytes) binary+=String.fromCharCode(byte);
  return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
function decode64(text:string):string {
  const b64=text.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-text.length%4)%4);
  const binary=atob(b64); const bytes=Uint8Array.from(binary,x=>x.charCodeAt(0));
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
}
async function makeCursor(secret:string, run:string, table:number, last:unknown[]|null):Promise<string>{
  const payload=encode64(JSON.stringify({v:1,run,table,last}));
  return `${payload}.${await sign(secret,`briefready:backup-cursor:v1:${payload}`)}`;
}
async function parseCursor(secret:string,cursor:string,run:string):Promise<{table:number;last:unknown[]|null}|null>{
  if(cursor.length>2048)return null;
  const [payload,signature,...rest]=cursor.split('.');
  if(!payload||!signature||rest.length||signature!==await sign(secret,`briefready:backup-cursor:v1:${payload}`))return null;
  try{
    const decoded=JSON.parse(decode64(payload));
    if(decoded?.v!==1||decoded.run!==run||!Number.isInteger(decoded.table)||decoded.table<0||decoded.table>=TABLES.length||!(decoded.last===null||Array.isArray(decoded.last)))return null;
    return {table:decoded.table,last:decoded.last};
  }catch{return null;}
}

function canonical(value:unknown):string {
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  const object=value as Record<string,unknown>;
  return `{${Object.keys(object).sort().map(key=>`${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
}

const RUN_ACCESS=`SELECT r.* FROM workspace_backup_runs r
    JOIN organizations o ON o.id=r.organization_id AND o.archived_at IS NULL AND o.kind IN ('personal','team')
    JOIN organization_members om ON om.organization_id=o.id AND om.user_id=? AND om.role='Owner'
    JOIN sessions s ON s.user_id=om.user_id AND s.digest=? AND s.expires>unixepoch()
    JOIN users u ON u.id=s.user_id AND s.security_version=u.security_version
    WHERE r.id=? AND r.organization_id=? AND r.actor=? AND r.expires>unixepoch() AND r.state='exporting'
      AND julianday(s.last_seen)>julianday('now','-30 minutes')
      AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.organization_id=o.id AND NOT EXISTS(
        SELECT 1 FROM members m WHERE m.project=p.token AND m.user_id=om.user_id AND m.role='Owner'))`;

async function authorizedRun(db:D1Database,organization:string,actor:string,digest:string,runId:string){
  const [,nonce,proof]=runId.split('_');
  if(!nonce || proof!==await sha256Hex(`backup-session:${nonce}:${digest}`))return null;
  return db.prepare(RUN_ACCESS)
    .bind(actor,digest,runId,organization,actor).first<any>();
}

function pageQuery(spec:TableSpec,organization:string,last:unknown[]|null){
  if(spec.name==='document_chunks'){
    const scope=`d.project IN (SELECT token FROM projects WHERE organization_id=?)`;
    let position='';let values:any[]=[organization];let offset=1;
    if(last){
      const key=String(last[0]??'');const index=Number(last[1]);offset=Number(last[2]);
      if(!key||!Number.isSafeInteger(index)||index<0||!Number.isSafeInteger(offset)||offset<0)return {sql:`SELECT c.key FROM document_chunks c JOIN document_store d ON d.key=c.key WHERE 0`,values:[]};
      if(offset===0){offset=1;position=` AND (c.key,c.chunk_index)>(?,?)`;values.push(key,index)}
      else {position=` AND c.key=? AND c.chunk_index=?`;values.push(key,index)}
    }
    const sql=`SELECT c.key,c.chunk_index,substr(c.data,?,?) AS data_fragment,length(c.data) AS total_chars,d.project
      FROM document_chunks c JOIN document_store d ON d.key=c.key WHERE ${scope}${position}
      ORDER BY c.key,c.chunk_index LIMIT 1`;
    return {sql,values:[offset,DOCUMENT_FRAGMENT_CHARS,...values]};
  }
  const alias=spec.select.includes(' JOIN ')?spec.name==='source_extractions'?'e':spec.name==='source_segments'?'s':spec.name==='document_chunks'?'c':spec.name==='work_versions'?'v':'' : '';
  const prefix=(column:string)=>alias?`${alias}.${column}`:column;
  const base=`${spec.select} WHERE ${spec.scope}`;
  const tuple=spec.pk.map(prefix).join(',');
  const after=last?` AND (${tuple}) > (${spec.pk.map(()=>'?').join(',')})`:'';
  const sql=`${base}${after} ORDER BY ${spec.pk.map(prefix).join(',')} LIMIT ?`;
  const values:any[] = spec.name==='audit_events'?[organization,organization]:[organization];
  if(last)values.push(...last);
  values.push(PAGE_ROWS);
  return {sql,values};
}

export function registerBackupRoutes(app:AppHono):void {
  app.post('/api/v1/organizations/:organization/backups',async(c)=>{
    const organization=c.req.param('organization'); const body=await jsonObject<{password?:string}>(c.req);
    const cookie=cookieFrom(c); const user=await requireAuth(c.env.DB,cookie??'');
    if(typeof body.password!=='string'||body.password.length<12||body.password.length>128)return jsonError(422,'Re-enter your password to start a workspace backup.');
    const throttleKey=`backup-start:${await sha256Hex(user.id)}`;
    const bucket=await c.env.DB.prepare(`INSERT INTO auth_rate_limits(scope_key,window_start,hits,updated) VALUES(?,unixepoch(),1,?)
      ON CONFLICT(scope_key) DO UPDATE SET hits=CASE WHEN auth_rate_limits.window_start<unixepoch()-900 THEN 1 ELSE auth_rate_limits.hits+1 END,
      window_start=CASE WHEN auth_rate_limits.window_start<unixepoch()-900 THEN unixepoch() ELSE auth_rate_limits.window_start END,updated=excluded.updated RETURNING hits`)
      .bind(throttleKey,nowIso()).first<any>();
    if(Number(bucket?.hits??99)>5)return jsonError(429,'Backup requests are temporarily limited. Try again later.');
    const account=await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id=?`).bind(user.id).first<any>();
    if(!account||!(await verifyPassword(body.password,account.password_hash)).valid)return jsonError(401,'Password confirmation failed.');
    const digest=await sha256Hex(cookie!); const nonce=uid();const id=`bkp_${nonce}_${await sha256Hex(`backup-session:${nonce}:${digest}`)}`; const stamp=nowIso(); const expires=nowUnix()+RUN_TTL;
    const org=await c.env.DB.prepare(`SELECT o.generation FROM organizations o JOIN organization_members om ON om.organization_id=o.id
      WHERE o.id=? AND o.kind IN ('personal','team') AND o.archived_at IS NULL AND om.user_id=? AND om.role='Owner'`).bind(organization,user.id).first<any>();
    if(!org)return jsonError(404,'Workspace unavailable.');
    const size=await c.env.DB.prepare('SELECT count(*) AS n FROM (SELECT 1 FROM projects WHERE organization_id=? LIMIT 101)').bind(organization).first<number>('n');
    if(Number(size)>100)return jsonError(413,'Workspace exceeds the 100-project restore limit.');
    const activeRun=await c.env.DB.prepare(`SELECT id FROM workspace_backup_runs WHERE organization_id=? AND state='exporting' AND expires>unixepoch() LIMIT 1`).bind(organization).first<any>();
    if(activeRun)return jsonError(409,'A workspace backup is already in progress.');
    const cutoff=await c.env.DB.prepare(`SELECT at,id FROM audit_events WHERE organization_id=? ORDER BY at DESC,id DESC LIMIT 1`).bind(organization).first<any>();
    const manifest=JSON.stringify({entries:[],table_counts:{},total_bytes:0,total_count:0});
    try{
      await atomicMutation(c.env.DB,ACTIVE_SESSION_SQL,[user.id,digest],[
        c.env.DB.prepare(`INSERT INTO workspace_backup_runs(id,organization_id,actor,generation,state,created,expires,cursor,audit_cutoff_at,audit_cutoff_id,manifest)
          VALUES(?,?,?,?,'exporting',?,?,NULL,?,?,?)`).bind(id,organization,user.id,Number(org.generation),stamp,expires,cutoff?.at??'',cutoff?.id??'',manifest),
        auditStatement(c.env.DB,{organizationId:organization,actorId:user.id},'backup.started',{type:'backup',id},{run_id:id,generation:Number(org.generation)},uid(),stamp),
      ],[
        {sql:`SELECT 1 FROM organizations o JOIN organization_members om ON om.organization_id=o.id
          WHERE o.id=? AND o.kind IN ('personal','team') AND o.archived_at IS NULL AND om.user_id=? AND om.role='Owner'
          AND NOT EXISTS(SELECT 1 FROM workspace_backup_runs busy WHERE busy.organization_id=o.id AND busy.state='exporting' AND busy.expires>unixepoch())
          AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.organization_id=o.id AND NOT EXISTS(
            SELECT 1 FROM members m WHERE m.project=p.token AND m.user_id=om.user_id AND m.role='Owner'))`,values:[organization,user.id]},
      ]);
    }catch(error){if(error instanceof MutationPreconditionError){
      const concurrent=await c.env.DB.prepare(`SELECT 1 FROM workspace_backup_runs WHERE organization_id=? AND state='exporting' AND expires>unixepoch()`).bind(organization).first();
      return concurrent?jsonError(409,'A workspace backup is already in progress.'):jsonError(403,'You must own every project in this workspace before exporting it.');
    }throw error;}
    return c.json({id,state:'exporting',generation:Number(org.generation),cursor:await makeCursor(c.env.BRIEFREADY_CSRF_SECRET||'',id,0,null),expires_at:expires,limits:{page_rows:PAGE_ROWS,page_bytes:PAGE_BYTES,total_bytes:MAX_ARCHIVE_BYTES,total_rows:MAX_ARCHIVE_ROWS}},201);
  });

  app.get('/api/v1/organizations/:organization/backups/:id',async(c)=>{
    const organization=c.req.param('organization'); const id=c.req.param('id'); const cookie=cookieFrom(c); const user=await requireAuth(c.env.DB,cookie??''); const digest=await sha256Hex(cookie!);
    const run=await authorizedRun(c.env.DB,organization,user.id,digest,id);
    if(!run)return jsonError(404,'Backup run unavailable.');
    return c.json({id,state:run.state,generation:Number(run.generation),cursor:run.cursor??await makeCursor(c.env.BRIEFREADY_CSRF_SECRET||'',id,0,null),manifest:safeJson(run.manifest,{})});
  });

  app.get('/api/v1/organizations/:organization/backups/:id/entries',async(c)=>{
    const organization=c.req.param('organization');const id=c.req.param('id');const cookie=cookieFrom(c);const user=await requireAuth(c.env.DB,cookie??'');const digest=await sha256Hex(cookie!);
    const run=await authorizedRun(c.env.DB,organization,user.id,digest,id);if(!run)return jsonError(404,'Backup run unavailable.');
    const secret=c.env.BRIEFREADY_CSRF_SECRET||'';const cursor=c.req.query('cursor')||'';const expected=run.cursor??await makeCursor(secret,id,0,null);
    const progress=safeJson<BackupProgress>(run.manifest,{entries:[],table_counts:{},total_bytes:0,total_count:0});
    const replay=cursor!==expected && cursor===progress.previous_cursor;
    if(cursor!==expected&&!replay)return jsonError(409,'Backup cursor changed. Resume from the current run state.');
    const parsed=await parseCursor(secret,cursor,id);if(!parsed)return jsonError(400,'Backup cursor is invalid.');
    const current=await c.env.DB.prepare(`SELECT generation FROM organizations WHERE id=? AND archived_at IS NULL`).bind(organization).first<any>();
    if(!current||Number(current.generation)!==Number(run.generation)){
      await c.env.DB.prepare(`UPDATE workspace_backup_runs SET state='stale' WHERE id=? AND state='exporting'`).bind(id).run();
      return jsonError(409,'Workspace changed during backup. Start a new run.');
    }
    let tableIndex=parsed.table;let last=parsed.last;let pageRows:any[]=[];let next:string|null=null;let path='';
    while(tableIndex<TABLES.length){
      const spec=TABLES[tableIndex]; const query=pageQuery(spec,organization,last);
      const result=await c.env.DB.prepare(query.sql).bind(...query.values).all<any>();
      pageRows=result.results??[];
      if(spec.name==='document_chunks'&&pageRows.length){
        const fragment=pageRows[0];const nextOffset=Number(fragment.fragment_offset??(last&&Number(last[2])>0?last[2]:1))+String(fragment.data_fragment??'').length;
        const offset=Number(fragment.fragment_offset??(last&&Number(last[2])>0?last[2]:1));
        pageRows=[{key:fragment.key,chunk_index:Number(fragment.chunk_index),project:fragment.project,offset,total_chars:Number(fragment.total_chars),data_fragment:fragment.data_fragment,final_fragment:nextOffset>Number(fragment.total_chars)}];
        const cursorLast=nextOffset>Number(fragment.total_chars)?[fragment.key,Number(fragment.chunk_index),0]:[fragment.key,Number(fragment.chunk_index),nextOffset];
        path=`${spec.name}/${String(Number(run.page_no)+(replay?0:1)).padStart(6,'0')}.jsonl`;
        const content=canonical({table:spec.name,row:pageRows[0]})+'\n';const bytes=new TextEncoder().encode(content);
        if(bytes.byteLength>PAGE_BYTES)return jsonError(413,'A document fragment exceeds the configured backup page limit.');
        next=await makeCursor(secret,id,tableIndex,cursorLast);
        break;
      }
      if(spec.name==='audit_events'){
        pageRows=pageRows.filter((row:any)=>row.at<run.audit_cutoff_at||(row.at===run.audit_cutoff_at&&row.id<=run.audit_cutoff_id));
      }
      if(pageRows.length){
        path=`${spec.name}/${String(Number(run.page_no)+(replay?0:1)).padStart(6,'0')}.jsonl`;
        let used=0, take=0;
        for(const row of pageRows){
          const size=new TextEncoder().encode(canonical({table:spec.name,row})).byteLength+1;
          if(used+size>PAGE_BYTES)break;
          used+=size;
          take++;
        }
        if(!take)return jsonError(413,`A single ${spec.name} record exceeds the ${PAGE_BYTES}-byte limit.`);
        pageRows=pageRows.slice(0,take);
        const keys=spec.pk.map((key)=>pageRows[pageRows.length-1][key]);
        next=await makeCursor(secret,id,tableIndex,keys);
        break;
      }
      tableIndex++;last=null;
    }
    const final=tableIndex>=TABLES.length;
    if(final)next=null;
    // Recheck scope and snapshot in the same statement that advances the cursor.
    const advance=async(cursor:string|null,manifest:string|null)=>{
      const result=await c.env.DB.prepare(`UPDATE workspace_backup_runs SET cursor=?,manifest=COALESCE(?,manifest),page_no=page_no+1
        WHERE id=? AND cursor IS ? AND EXISTS (${RUN_ACCESS} AND o.generation=r.generation)`)
        .bind(cursor,manifest,id,run.cursor??null,user.id,digest,id,organization,user.id).run();
      return result.meta.changes===1;
    };

    if(pageRows.length){
      const records=pageRows.map((row)=>canonical({table:TABLES[tableIndex].name,row}));const content=records.join('\n')+'\n';const bytes=new TextEncoder().encode(content);
      const totals=progress;
      const sha=await sha256Hex(content);const entry={path,bytes:bytes.byteLength,sha256:sha,count:pageRows.length};
      if(replay){
        const prior=totals.entries.at(-1);
        const access=await c.env.DB.prepare(RUN_ACCESS+' AND o.generation=r.generation AND r.cursor=?')
          .bind(user.id,digest,id,organization,user.id,run.cursor).first();
        if(!access||prior?.path!==path||prior.sha256!==sha||next!==run.cursor)
          return jsonError(409,'Page changed. Restart the backup.');
        return c.json({...entry,data:encode64(content),next_cursor:next,complete:false});
      }
      totals.previous_cursor=cursor;
      totals.entries.push(entry);totals.table_counts[TABLES[tableIndex].name]=(totals.table_counts[TABLES[tableIndex].name]||0)+pageRows.length;totals.total_bytes+=bytes.byteLength;totals.total_count+=pageRows.length;
      if(totals.total_bytes>MAX_ARCHIVE_BYTES||totals.total_count>MAX_ARCHIVE_ROWS)return jsonError(413,'Workspace exceeds the documented backup size limit.');
      const nextCursor=final?'done':next;
      if(!await advance(nextCursor,JSON.stringify(totals)))return jsonError(409,'Backup cursor, authorization or workspace changed.');
      return c.json({path,bytes:bytes.byteLength,sha256:sha,count:pageRows.length,data:encode64(content),next_cursor:nextCursor==='done'?null:nextCursor,complete:final});
    }
    // A workspace with no records still returns a terminal page.
    if(replay)return jsonError(409,'Backup page changed.');
    if(!await advance('done',null))return jsonError(409,'Backup cursor, authorization or workspace changed.');
    return c.json({path:null,bytes:0,sha256:await sha256Hex(''),count:0,data:'',next_cursor:null,complete:true});
  });

  app.post('/api/v1/organizations/:organization/backups/:id/finalize',async(c)=>{
    const organization=c.req.param('organization');const id=c.req.param('id');const body=await jsonObject<{manifest?:any}>(c.req);const cookie=cookieFrom(c);const user=await requireAuth(c.env.DB,cookie??'');const digest=await sha256Hex(cookie!);
    const run=await authorizedRun(c.env.DB,organization,user.id,digest,id);if(!run)return jsonError(404,'Backup run unavailable.');
    if(run.cursor!=='done')return jsonError(409,'Backup entries are not complete.');
    const current=await c.env.DB.prepare(`SELECT generation FROM organizations WHERE id=? AND archived_at IS NULL`).bind(organization).first<any>();
    if(!current||Number(current.generation)!==Number(run.generation)){await c.env.DB.prepare(`UPDATE workspace_backup_runs SET state='stale' WHERE id=?`).bind(id).run();return jsonError(409,'Workspace changed during backup. Start a new run.');}
    const serverManifest=safeJson(run.manifest,{entries:[],table_counts:{},total_bytes:0,total_count:0});
    if(!body.manifest||body.manifest.format!=='briefready.workspace.v1'||body.manifest.organizationId!==organization||body.manifest.generation!==Number(run.generation)||JSON.stringify(body.manifest.entries)!==JSON.stringify(serverManifest.entries)||Number(body.manifest.totalBytes)!==serverManifest.total_bytes)return jsonError(422,'Manifest does not match the server-observed export pages.');
    const cutoff=run.audit_cutoff_at?{at:run.audit_cutoff_at,id:run.audit_cutoff_id}:null;
    const manifestBase={format:'briefready.workspace.v1',organizationId:organization,generation:Number(run.generation),entries:serverManifest.entries,schemaVersion:18,deliveryHistory:'disconnected-mappings',createdAt:run.created,auditCutoff:cutoff,tableCounts:serverManifest.table_counts,totalBytes:serverManifest.total_bytes,entryCount:serverManifest.total_count,exclusions:['users and credentials','sessions','invitations and digests','recovery codes','security events','rate limits','provider secrets','delivery credentials, connections, OAuth, jobs, receipts and snapshots and active delegations','active semantic leases','regenerable semantic vectors and caches','mutation assertions','backup bookkeeping']};
    const manifest={...manifestBase,manifestSha256:await sha256Hex(canonical(manifestBase))};
    const stamp=nowIso();
    try{
      await atomicMutation(c.env.DB,ACTIVE_SESSION_SQL,[user.id,digest],[
        c.env.DB.prepare(`UPDATE workspace_backup_runs SET state='complete',manifest=? WHERE id=? AND state='exporting' AND generation=? AND cursor='done'`).bind(JSON.stringify(manifest),id,Number(run.generation)),
        auditStatement(c.env.DB,{organizationId:organization,actorId:user.id},'backup.completed',{type:'backup',id},{run_id:id,generation:Number(run.generation),total_bytes:serverManifest.total_bytes},uid(),stamp),
      ],[{sql:`${RUN_ACCESS} AND o.generation=r.generation AND r.cursor='done'`,values:[user.id,digest,id,organization,user.id]}]);
    }catch(error){if(error instanceof MutationPreconditionError)return jsonError(409,'Backup authorization or workspace generation changed.');throw error;}
    return c.json({state:'complete',manifest});
  });

  app.post('/api/v1/organizations/:organization/backups/:id/cancel',async(c)=>{
    const organization=c.req.param('organization');const id=c.req.param('id');const cookie=cookieFrom(c);const user=await requireAuth(c.env.DB,cookie??'');const digest=await sha256Hex(cookie!);
    const run=await authorizedRun(c.env.DB,organization,user.id,digest,id);if(!run)return jsonError(404,'Backup run unavailable.');
    await atomicMutation(c.env.DB,ACTIVE_SESSION_SQL,[user.id,digest],[
      c.env.DB.prepare(`UPDATE workspace_backup_runs SET state='cancelled',manifest=NULL,cursor=NULL WHERE id=? AND state='exporting'`).bind(id),
      auditStatement(c.env.DB,{organizationId:organization,actorId:user.id},'backup.cancelled',{type:'backup',id},{run_id:id},uid(),nowIso()),
    ],[{sql:RUN_ACCESS,values:[user.id,digest,id,organization,user.id]}]);
    return c.json({state:'cancelled'});
  });
}
