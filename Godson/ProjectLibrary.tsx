import React, {useEffect,useState} from "react";
import {ArrowRight, ArrowUpRight, FileText, FolderOpen, Layers3, Plus, Search, Workflow} from "lucide-react";
import {Invitation,OrganizationInvitation,request} from "./Account";
import "./library.css";
import {Wireframe} from "./Wireframe";

type Entry = {token:string; name:string; updated:string; project_type:string;organization_id?:string};
type Props = {projects:Entry[]; signedIn:boolean; samples:string[][]; open:(id:string)=>void; join:(id:string)=>void; start:(source?:string,organizationId?:string)=>void};

const stageNames = ["Request","Decision","Brief"];
const previews = [
  ["Customers should browse the catalogue and buy online.","Can shoppers check out without an account?","Checkout scope and account requirements."],
  ["Clients should sign in to a portal and review documents.","Who can see each client’s documents?","Access roles and document review criteria."],
  ["Build a landing page for our summer campaign.","What action should visitors take?","Launch scope and conversion criteria."],
];

export function ProjectLibrary({projects,signedIn,samples,open,join,start}:Props){
 const [sample,select]=useState(0),[stage,step]=useState(0),[query,search]=useState("");
 const [organizations,setOrganizations]=useState<any[]>([]),[organization,setOrganization]=useState(""),[audit,setAudit]=useState<any[]>([]),[members,setMembers]=useState<any[]>([]),[orgError,setOrgError]=useState("");
 useEffect(()=>{if(!signedIn)return;request("/api/v1/organizations").then(result=>{const list=result.organizations||[];setOrganizations(list);setOrganization(current=>list.some((item:any)=>item.id===current)?current:(list[0]?.id||""))}).catch(e=>setOrgError(String(e)))},[signedIn]);
 useEffect(()=>{if(!signedIn||!organization)return;Promise.all([request(`/api/v1/organizations/${encodeURIComponent(organization)}/audit?limit=15`),request(`/api/v1/organizations/${encodeURIComponent(organization)}/members`)]).then(([a,m])=>{setAudit(a.events||[]);setMembers(m.members||[])}).catch(e=>setOrgError(String(e)))},[signedIn,organization]);
 const entries=projects.filter(p=>(!signedIn||!organization||p.organization_id===organization)&&(p.name+" "+p.project_type).toLowerCase().includes(query.trim().toLowerCase()));
 return <section className="atlas">
   <div className="atlas-heading"><div><h1>Project library</h1><p>Your requests, decisions, and handoffs in one workspace.</p></div><button className="atlas-primary" onClick={()=>start(undefined,organization||undefined)}><Plus size={16}/>New project</button></div>
   {signedIn&&<section className="organization-panel"><div className="org-switch"><label>Organization<select aria-label="Active organization" value={organization} onChange={e=>setOrganization(e.target.value)}>{organizations.map(org=><option key={org.id} value={org.id}>{org.name} · {org.role}</option>)}</select></label><button onClick={async()=>{const name=window.prompt("Organization name");if(!name?.trim())return;try{const org=await request("/api/v1/organizations","POST",{name});setOrganizations(items=>[...items,org]);setOrganization(org.id);setOrgError("")}catch(e){setOrgError(String(e))}}}>Create organization</button>
   <button disabled={!organization} onClick={async()=>{const handle=window.prompt("Invite account handle");if(!handle)return;const role=window.confirm("Make this person an organization admin?")?"Admin":"Member";try{const invite=await request(`/api/v1/organizations/${encodeURIComponent(organization)}/invitations`,"POST",{handle,role});window.alert(`Share this one-time organization invitation with ${invite.invited}:\n\n${invite.invitation}`)}catch(e){setOrgError(String(e))}}}>Invite member</button></div>
   <details><summary>Members and recent audit</summary><div className="org-audit"><h3>Members</h3><ul>{members.map(m=><li key={m.user_id}>{m.handle} · {m.role}</li>)}</ul><h3>Recent changes</h3><ol>{audit.map(e=><li key={e.id}><time>{new Date(e.at).toLocaleString()}</time> {e.action} <span>{e.resource_type}</span></li>)}</ol><OrganizationInvitation joined={async()=>{try{const result=await request("/api/v1/organizations");setOrganizations(result.organizations||[]);setOrgError("")}catch(e){setOrgError(String(e))}}}/></div></details>{orgError&&<p role="alert">{orgError}</p>}</section>}
   <section className="demo-surface" aria-label="Interactive project example">
     <div className="demo-story"><span className="demo-caption"><Workflow size={16}/>Workflow preview</span>
       <h2>Inside a brief.</h2>
       <label className="demo-select">Sample project<select value={sample} onChange={e=>{select(Number(e.target.value));step(0)}}>{samples.map(([name],i)=><option value={i} key={name}>{name}</option>)}</select></label>
       <div className="sequence" aria-label="Preview stage">{stageNames.map((name,i)=><button key={name} onClick={()=>step(i)} aria-pressed={i===stage}>{name}</button>)}</div>
       <p className="sample-copy" key={sample+":"+stage} aria-live="polite">{previews[sample][stage]}</p>
       <button className="sample-start" onClick={()=>start(samples[sample][1],organization||undefined)}>Use this request <ArrowUpRight size={16}/></button>
     </div>
     <div className="prism-field"><div className="prism-halo"/><Wireframe stage={stage}/><div className="prism-legend" aria-hidden="true"><span/> {stageNames[stage]} layer</div></div>
   </section>
   <section className="project-index"><div className="index-head"><h2>Your projects <span>{projects.length}</span></h2>{projects.length>0&&<label className="index-search"><Search size={16}/><input aria-label="Find a project" placeholder="Find a project…" value={query} onChange={e=>search(e.target.value)}/></label>}</div>
    {entries.length?entries.map(p=><button className="index-row" key={p.token} onClick={()=>open(p.token)}><span className="index-icon"><FileText size={20}/></span><strong>{p.name}</strong><span>{p.project_type}</span><time>{new Date(p.updated).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</time><ArrowRight size={17}/></button>):
    <div className="index-empty"><span className="index-icon"><FolderOpen size={22}/></span><div><strong>{projects.length?"No matching projects":"No projects yet"}</strong><p>{projects.length?"Try another name or project type.":"Start with a client request or try the sample above."}</p></div></div>}
   </section>{signedIn&&<div className="index-invite"><Layers3 size={16}/><Invitation open={join}/></div>}
 </section>;
}
