import { questionDialog, confirmAction } from "./questionDialog";
import React, {useEffect,useRef,useState} from "react";
import {ArrowRight, ArrowUpRight, FileText, FolderOpen, Layers3, Plus, Search, Workflow} from "lucide-react";
import {Invitation,OrganizationInvitation,request} from "./Account";
import "./library.css";


type Entry = {token:string; name:string; updated:string; project_type:string;organization_id?:string};
type Org = {id:string;name:string;role:"Owner"|"Admin"|"Member"};
type Member = {user_id:string;handle:string;role:"Owner"|"Admin"|"Member"};
type AuditCursor={before:string;before_id:string};
type Destination = {id:string;name:string};
type Props = {projects:Entry[];projectState:"loading"|"ready"|"error";retryProjects:()=>void;selectedOrganization:string;onOrganization:(destination:Destination)=>void;signedIn:boolean;userId:string|null;samples:string[][];open:(id:string)=>void;join:(id:string)=>void;start:(source?:string,destination?:Destination)=>void};

function canonicalJson(value:any):string{
 if(value===null||typeof value!=="object")return JSON.stringify(value);
 if(Array.isArray(value))return `[${value.map(canonicalJson).join(",")}]`;
 return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

const stageNames = ["Request","Decision","Brief"];
const previews = [
  ["Customers should browse the catalogue and buy online.","Can shoppers check out without an account?","Checkout scope and account requirements."],
  ["Clients should sign in to a portal and review documents.","Who can see each client’s documents?","Access roles and document review criteria."],
  ["Build a landing page for our summer campaign.","What action should visitors take?","Launch scope and conversion criteria."],
];

export function ProjectLibrary({projects,projectState,retryProjects,selectedOrganization,onOrganization,signedIn,userId,samples,open,join,start}:Props){
 const [sample,select]=useState(0),[stage,step]=useState(0),[query,search]=useState("");
 const [organizations,setOrganizations]=useState<Org[]>([]),[organizationsFor,setOrganizationsFor]=useState<string|null>(null),[organization,setOrganization]=useState(selectedOrganization);
 const [members,setMembers]=useState<Member[]>([]),[membersFor,setMembersFor]=useState(""),[canManageMembers,setCanManageMembers]=useState(false);
 const [audit,setAudit]=useState<any[]>([]),[auditFor,setAuditFor]=useState(""),[auditNext,setAuditNext]=useState<AuditCursor|null>(null),[auditCursor,setAuditCursor]=useState<AuditCursor|null>(null),[auditHistory,setAuditHistory]=useState<(AuditCursor|null)[]>([]);
 const [organizationError,setOrganizationError]=useState(""),[orgAttempt,retryOrganizations]=useState(0),[orgError,setOrgError]=useState(""),[replacementOwner,setReplacementOwner]=useState("");
 const [backupBusy,setBackupBusy]=useState(false),[backupProgress,setBackupProgress]=useState(""),[backupPrompt,setBackupPrompt]=useState(false),[backupPassword,setBackupPassword]=useState("");
 const backupCancelRequested=useRef(false);
 const visibleOrganizations=organizationsFor===userId?organizations:[];
 const activeOrganization=visibleOrganizations.some(org=>org.id===organization)?organization:"";
 const currentOrg=visibleOrganizations.find(org=>org.id===activeOrganization);
 const destination={id:activeOrganization,name:currentOrg?.name||""};
 const organizationLoading=signedIn&&organizationsFor!==userId;
 useEffect(()=>{
   if(!organizationLoading&&!organizationError)onOrganization({id:activeOrganization,name:currentOrg?.name||""});
 },[organizationLoading,organizationError,activeOrganization,currentOrg?.name,onOrganization]);
 const canViewAudit=currentOrg?.role==="Owner"||currentOrg?.role==="Admin";

 useEffect(()=>{
   let current=true;
   setOrganizationError("");setOrganizations([]);setOrganizationsFor(null);setMembers([]);setMembersFor("");setAudit([]);setAuditFor("");setCanManageMembers(false);setAuditCursor(null);setAuditHistory([]);setAuditNext(null);setOrgError("");
   if(!signedIn||!userId){setOrganization("");return()=>{current=false}}
   request("/api/v1/organizations").then(result=>{
     if(!current)return;
     const list=(result.organizations||[]) as Org[];
     setOrganizations(list);setOrganizationsFor(userId);
     setOrganization(old=>list.some(org=>org.id===old)?old:(list[0]?.id||""));
   }).catch(error=>{if(current){setOrganizationsFor(userId);setOrganization("");setOrganizationError(String(error))}});
   return()=>{current=false};
 },[signedIn,userId,orgAttempt]);

 useEffect(()=>{
   let current=true;
   setMembers([]);setMembersFor("");setAudit([]);setAuditFor("");setAuditNext(null);setOrgError("");
   if(!signedIn||!userId||!activeOrganization)return()=>{current=false};
   const base=`/api/v1/organizations/${encodeURIComponent(activeOrganization)}`;
   request(`${base}/members`).then(result=>{if(current){setMembers(result.members||[]);setCanManageMembers(Boolean(result.can_manage));setMembersFor(activeOrganization)}})
     .catch(error=>{if(current){setCanManageMembers(false);setOrgError(String(error))}});
   if(canViewAudit){
     const cursor=auditCursor?`&before=${encodeURIComponent(auditCursor.before)}&before_id=${encodeURIComponent(auditCursor.before_id)}`:"";
     request(`${base}/audit?limit=15${cursor}`).then(result=>{if(current){setAudit(result.events||[]);setAuditNext(result.next_cursor||null);setAuditFor(activeOrganization)}})
       .catch(error=>{if(current){setAudit([]);setAuditFor(activeOrganization);setOrgError(String(error))}});
   }else{setAudit([]);setAuditFor(activeOrganization)}
   return()=>{current=false};
 },[signedIn,userId,activeOrganization,canViewAudit,auditCursor]);

 useEffect(()=>{
   setAuditHistory([]);setAuditCursor(null);setReplacementOwner("");setBackupPassword("");setBackupPrompt(false);setBackupProgress("");
   return ()=>{backupCancelRequested.current=true};
 },[activeOrganization,userId]);

 async function refreshOrganizations(preferred?:string){
   const result=await request("/api/v1/organizations");const list=(result.organizations||[]) as Org[];setOrganizations(list);setOrganizationsFor(userId);
   setOrganization(old=>preferred&&list.some(org=>org.id===preferred)?preferred:list.some(org=>org.id===old)?old:(list[0]?.id||""));
 }
 async function changeMemberRole(member:Member,role:string){
   if(role===member.role||!await confirmAction("Change organization role?", `${member.handle} will move from ${member.role} to ${role} in ${currentOrg?.name}. This changes what they can manage in the workspace.`, "Change role"))return;
   try{await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/members/${encodeURIComponent(member.user_id)}`,"PATCH",{role});
     const result=await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/members`);setMembers(result.members||[]);setMembersFor(activeOrganization);setCanManageMembers(Boolean(result.can_manage));await refreshOrganizations();setOrgError("");
   }catch(error){setOrgError(String(error))}
 }
 async function removeMember(member:Member){
   const replacement=shownMembers.find(candidate=>candidate.user_id===replacementOwner&&candidate.user_id!==member.user_id);
   const transfer=replacement?` Sole-owned projects will be assigned to ${replacement.handle} if a transfer is required.`:" If they solely own any projects, choose a replacement before trying again.";
   if(!await confirmAction("Remove organization member?",`${member.handle} will lose access through ${currentOrg?.name}.${transfer}`,"Remove member"))return;
   try{await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/members/${encodeURIComponent(member.user_id)}`,"DELETE",replacement?{replacement_owner:replacement.user_id}:{});
     setReplacementOwner("");const result=await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/members`);setMembers(result.members||[]);setMembersFor(activeOrganization);setCanManageMembers(Boolean(result.can_manage));await refreshOrganizations();setOrgError("");
   }catch(error){setOrgError(String(error))}
 }
 async function downloadWorkspaceBackup(password:string){
   if(!activeOrganization||currentOrg?.role!=="Owner"||backupBusy||!password)return;
   backupCancelRequested.current=false;setOrgError("");setBackupPassword("");setBackupBusy(true);setBackupProgress("Starting backup…");
   let runId="";
   try{
     const started=await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/backups`,"POST",{password});runId=started.id;
     let cursor=started.cursor;const entries:any[]=[];const archivePages:any[]=[];let totalBytes=0;let pageCount=0;
     while(cursor){
       const page=await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/backups/${encodeURIComponent(runId)}/entries?cursor=${encodeURIComponent(cursor)}`);
       const binary=atob(page.data.replaceAll("-","+").replaceAll("_","/"));const bytes=Uint8Array.from(binary,(value)=>value.charCodeAt(0));
       if(bytes.byteLength!==page.bytes)throw new Error("Backup page size did not match its manifest.");
       const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(byte=>byte.toString(16).padStart(2,"0")).join("");
       if(digest!==page.sha256)throw new Error("Backup page checksum verification failed.");
       const content=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
       if(content){entries.push({path:page.path,bytes:page.bytes,sha256:page.sha256,count:page.count});archivePages.push({type:"entry",path:page.path,bytes:page.bytes,sha256:page.sha256,count:page.count,data:page.data});}
       totalBytes+=page.bytes;pageCount++;
       cursor=page.next_cursor;
       setBackupProgress(`Reading backup page ${pageCount}…`);
       if(backupCancelRequested.current){await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/backups/${encodeURIComponent(runId)}/cancel`,"POST",{});setBackupProgress("Backup cancelled.");return;}
       if(totalBytes>8*1024*1024)throw new Error("This workspace exceeds the 8 MiB backup limit.");
     }
     if(backupCancelRequested.current){await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/backups/${encodeURIComponent(runId)}/cancel`,"POST",{});setBackupProgress("Backup cancelled.");return;}
     const manifestInput={format:"briefready.workspace.v1",organizationId:activeOrganization,generation:started.generation,entries,totalBytes};
     const finalized=await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/backups/${encodeURIComponent(runId)}/finalize`,"POST",{manifest:manifestInput});
     const {manifestSha256,...manifestBody}=finalized.manifest;
     const manifestDigest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonicalJson(manifestBody))))).map(byte=>byte.toString(16).padStart(2,"0")).join("");
     if(manifestDigest!==manifestSha256||canonicalJson(manifestBody.entries)!==canonicalJson(entries)||manifestBody.totalBytes!==totalBytes||manifestBody.organizationId!==activeOrganization)throw new Error("Workspace manifest checksum verification failed.");
     if(backupCancelRequested.current)return;
     const archive=[JSON.stringify({type:"manifest",manifest:finalized.manifest}),...archivePages.map((page)=>JSON.stringify(page))].join("\n")+"\n";
     const url=URL.createObjectURL(new Blob([archive],{type:"application/x-ndjson;charset=utf-8"}));
     const link=document.createElement("a");link.href=url;link.download=`briefready-${activeOrganization.replace(/[^a-zA-Z0-9_-]/g,"_")}-backup.jsonl`;link.click();URL.revokeObjectURL(url);
     setBackupProgress(`Backup verified · ${finalized.manifest.entryCount} records · ${finalized.manifest.totalBytes} bytes`);
     setBackupPrompt(false);setBackupPassword("");
   }catch(error){
     if(runId){try{await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/backups/${encodeURIComponent(runId)}/cancel`,"POST",{})}catch{}}
     setOrgError(String(error));setBackupProgress("");
   }finally{backupCancelRequested.current=false;setBackupBusy(false)}
 }
 const scopedProjects=projects.filter(project=>!signedIn||Boolean(activeOrganization&&project.organization_id===activeOrganization));
 const entries=scopedProjects.filter(project=>(project.name+" "+project.project_type).toLowerCase().includes(query.trim().toLowerCase()));
 const shownMembers=membersFor===activeOrganization?members:[];
 const shownAudit=auditFor===activeOrganization?audit:[];

 return <section className="atlas">
       <div className="atlas-heading"><div><span className="kicker">Workspace</span><h1>Your workspace</h1><p>Requests, decisions and handoffs for {currentOrg?.name||"your projects"}.</p></div><button className="atlas-primary" disabled={organizationLoading||Boolean(organizationError)} onClick={()=>start(undefined,destination)}><Plus size={16}/>New project</button></div>
   {signedIn&&<section className="organization-panel">
     <div className="org-switch"><label>Organization<select aria-label="Active organization" value={activeOrganization} onChange={event=>{setOrganization(event.target.value);setAuditCursor(null);setAuditHistory([])}}>{visibleOrganizations.map(org=><option key={org.id} value={org.id}>{org.name} · {org.role}</option>)}</select></label>
     </div>
   </section>}
   <section className="project-index"><div className="index-head"><h2>Your projects <span>{entries.length}</span></h2>{scopedProjects.length>0&&<label className="index-search"><Search size={16}/><input aria-label="Find a project" placeholder="Find a project…" value={query} onChange={event=>search(event.target.value)}/></label>}</div>
     {organizationError?<p role="alert">Organizations could not load. <button onClick={()=>retryOrganizations(value=>value+1)}>Retry organizations</button></p>
      :projectState==="error"?<p role="alert">Projects could not load. <button onClick={retryProjects}>Retry projects</button></p>
      :organizationLoading||projectState==="loading"?<p role="status">Loading projects…</p>
      :entries.length?entries.map(project=><button className="index-row" key={project.token} onClick={()=>open(project.token)}><span className="index-icon"><FileText size={20}/></span><strong>{project.name}</strong><span>{project.project_type}</span><time>{new Date(project.updated).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</time><ArrowRight size={17}/></button>):
       <div className="index-empty"><span className="index-icon"><FolderOpen size={22}/></span><div><strong>{scopedProjects.length?"No matching projects":"No projects yet"}</strong><p>{scopedProjects.length?"Try another name or project type.":"Start with a client request or try the sample below."}</p></div></div>}
   </section>
   {signedIn&&<details className="organization-panel">
     <summary>Organization settings</summary>
     <section aria-label="Organization settings">
     <div className="org-switch">
       <button onClick={async()=>{const name=await questionDialog({title:"Create organization",action:"Create organization",input:{label:"Organization name",maxLength:100}});if(!name?.trim())return;try{const org=await request("/api/v1/organizations","POST",{name});await refreshOrganizations(org.id);setOrgError("")}catch(error){setOrgError(String(error))}}}>Create organization</button>
       {currentOrg&&(currentOrg.role==="Owner"||currentOrg.role==="Admin")&&<button disabled={!activeOrganization} onClick={async()=>{const handle=await questionDialog({title:`Invite to ${currentOrg.name}`,action:"Continue",input:{label:"Account handle",maxLength:48}});if(!handle)return;const role=currentOrg.role==="Owner"?await questionDialog({title:"Choose invitation role",action:"Create invitation",message:"Members can collaborate on assigned projects. Admins can also manage the workspace.",choices:["Member","Admin"]}):"Member";if(!role)return;try{const invite=await request(`/api/v1/organizations/${encodeURIComponent(activeOrganization)}/invitations`,"POST",{handle,role});await questionDialog({title:"Invitation created",message:`Share this one-time code with ${invite.invited}:\n\n${invite.invitation}`,action:"Done",info:true,copyText:invite.invitation})}catch(error){setOrgError(String(error))}}}>Invite member</button>}
       {currentOrg?.role==="Owner"&&<button disabled={backupBusy} onClick={()=>{setBackupPassword("");setBackupPrompt(value=>!value)}}>{backupBusy?"Creating backup…":"Download workspace backup"}</button>}
     </div>
     {backupPrompt&&currentOrg?.role==="Owner"&&<form className="backup-reauth" onSubmit={event=>{event.preventDefault();void downloadWorkspaceBackup(backupPassword)}}>
       <label>Confirm your password<input type="password" disabled={backupBusy} autoComplete="current-password" minLength={12} maxLength={128} value={backupPassword} onChange={event=>setBackupPassword(event.target.value)} required/></label>
       <button type="submit" disabled={backupBusy||backupPassword.length<12}>{backupBusy?"Creating…":"Start backup"}</button>
       <button type="button" disabled={backupBusy} onClick={()=>{setBackupPrompt(false);setBackupPassword("")}}>Cancel</button>
     </form>}
     {backupBusy&&<button type="button" onClick={()=>{backupCancelRequested.current=true}}>Cancel backup</button>}
     {currentOrg?.role==="Owner"&&<details><summary>Restore a workspace</summary>
       <p>Restore is available only through the local recovery console. An operator must start it with a backup and a separate, stopped local database. Sign in as the destination owner before stopping the local Worker.</p>
       <p>The console verifies the archive and asks for your password before staging and activation. Existing projects stay unchanged. This site cannot accept restore uploads.</p>
     </details>}
     {backupProgress&&<p role="status">{backupProgress}</p>}
     <details><summary>Members and recent audit</summary><div className="org-audit"><h3>Members</h3>
       {shownMembers.length===0?<p>No members to display.</p>:<ul>{shownMembers.map(member=><li key={member.user_id}><span>{member.handle} · {member.role}</span>
         {canManageMembers&&currentOrg?.role==="Owner"&&<select aria-label={`Role for ${member.handle}`} value={member.role} onChange={event=>void changeMemberRole(member,event.target.value)}>
           <option value="Owner">Owner</option><option value="Admin">Admin</option><option value="Member">Member</option>
         </select>}
         {canManageMembers&&(currentOrg?.role==="Owner"||member.role==="Member")&&<button onClick={()=>void removeMember(member)}>Remove</button>}
       </li>)}</ul>}
       {currentOrg?.role==="Owner"&&<label>Replacement for solely owned projects<select value={replacementOwner} onChange={event=>setReplacementOwner(event.target.value)}><option value="">Choose if needed</option>{shownMembers.map(member=><option key={member.user_id} value={member.user_id}>{member.handle} · {member.role}</option>)}</select></label>}
       <h3>Recent changes</h3>{canViewAudit?<><ol>{shownAudit.map(event=><li key={event.id}><time>{new Date(event.at).toLocaleString()}</time> {event.action} <span>{event.resource_type}</span></li>)}</ol>
         <div className="audit-pagination"><button disabled={!auditHistory.length} onClick={()=>{setAuditCursor(auditHistory[auditHistory.length-1]);setAuditHistory(history=>history.slice(0,-1))}}>Previous</button><button disabled={!auditNext} onClick={()=>{if(auditNext){setAuditHistory(history=>[...history,auditCursor]);setAuditCursor(auditNext)}}}>Next</button></div>
       </>:<p>Organization audit is available to Owners and Admins.</p>}
       <OrganizationInvitation joined={async organizationId=>{try{await refreshOrganizations(organizationId);setOrgError("")}catch(error){setOrgError(String(error))}}}/>
     </div></details>{orgError&&<p role="alert">{orgError}</p>}
     </section>
   </details>}
   <section className="demo-surface" aria-label="Interactive project example">
     <div className="demo-story"><span className="demo-caption"><Workflow size={16}/>Workflow preview · illustrative sample</span><h2>Inside a brief.</h2>
       <label className="demo-select">Sample project<select value={sample} onChange={event=>{select(Number(event.target.value));step(0)}}>{samples.map(([name],index)=><option value={index} key={name}>{name}</option>)}</select></label>
       <div className="sequence" aria-label="Preview stage">{stageNames.map((name,index)=><button key={name} onClick={()=>step(index)} aria-pressed={index===stage}>{name}</button>)}</div>
       <p className="sample-copy" key={sample+":"+stage} aria-live="polite">{previews[sample][stage]}</p>
       <button className="sample-start" disabled={organizationLoading||Boolean(organizationError)} onClick={()=>start(samples[sample][1],destination)}>Use this request <ArrowUpRight size={16}/></button>
     </div>
     <div className="demo-diagram" aria-hidden="true">
       {stage===0 ? <><span>Client request</span><mark>{previews[sample][0]}</mark></>
         : stage===1 ? <><span>Question to review</span><strong>{previews[sample][1]}</strong><small>Proposed · Awaiting review</small></>
           : <><span>Compiled brief</span><strong>{previews[sample][2]}</strong><small>Scope · Owner · Acceptance criteria</small></>}
     </div>
   </section>
   {signedIn&&<div className="index-invite"><Layers3 size={16}/><Invitation open={join}/></div>}
 </section>;
}
