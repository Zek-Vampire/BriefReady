import React, {useState} from "react";
import {ArrowRight, ArrowUpRight, FileText, FolderOpen, Layers3, Plus, Search, Workflow} from "lucide-react";
import {Invitation} from "./Account";
import "./library.css";
import {Wireframe} from "./Wireframe";

type Entry = {token:string; name:string; updated:string; project_type:string};
type Props = {projects:Entry[]; signedIn:boolean; samples:string[][]; open:(id:string)=>void; join:(id:string)=>void; start:(source?:string)=>void};

const stageNames = ["Request","Decision","Brief"];
const previews = [
  ["Customers should browse the catalogue and buy online.","Can shoppers check out without an account?","Checkout scope and account requirements."],
  ["Clients should sign in to a portal and review documents.","Who can see each client’s documents?","Access roles and document review criteria."],
  ["Build a landing page for our summer campaign.","What action should visitors take?","Launch scope and conversion criteria."],
];

export function ProjectLibrary({projects,signedIn,samples,open,join,start}:Props){
 const [sample,select]=useState(0),[stage,step]=useState(0),[query,search]=useState("");
 const entries=projects.filter(p=>(p.name+" "+p.project_type).toLowerCase().includes(query.trim().toLowerCase()));
 return <section className="atlas">
   <div className="atlas-heading"><div><h1>Project library</h1><p>Your requests, decisions, and handoffs in one workspace.</p></div><button className="atlas-primary" onClick={()=>start()}><Plus size={16}/>New project</button></div>
   <section className="demo-surface" aria-label="Interactive project example">
     <div className="demo-story"><span className="demo-caption"><Workflow size={16}/>Workflow preview</span>
       <h2>Inside a brief.</h2>
       <label className="demo-select">Sample project<select value={sample} onChange={e=>{select(Number(e.target.value));step(0)}}>{samples.map(([name],i)=><option value={i} key={name}>{name}</option>)}</select></label>
       <div className="sequence" aria-label="Preview stage">{stageNames.map((name,i)=><button key={name} onClick={()=>step(i)} aria-pressed={i===stage}>{name}</button>)}</div>
       <p className="sample-copy" key={sample+":"+stage} aria-live="polite">{previews[sample][stage]}</p>
       <button className="sample-start" onClick={()=>start(samples[sample][1])}>Use this request <ArrowUpRight size={16}/></button>
     </div>
     <div className="prism-field"><div className="prism-halo"/><Wireframe stage={stage}/><div className="prism-legend" aria-hidden="true"><span/> {stageNames[stage]} layer</div></div>
   </section>
   <section className="project-index"><div className="index-head"><h2>Your projects <span>{projects.length}</span></h2>{projects.length>0&&<label className="index-search"><Search size={16}/><input aria-label="Find a project" placeholder="Find a project…" value={query} onChange={e=>search(e.target.value)}/></label>}</div>
    {entries.length?entries.map(p=><button className="index-row" key={p.token} onClick={()=>open(p.token)}><span className="index-icon"><FileText size={20}/></span><strong>{p.name}</strong><span>{p.project_type}</span><time>{new Date(p.updated).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</time><ArrowRight size={17}/></button>):
    <div className="index-empty"><span className="index-icon"><FolderOpen size={22}/></span><div><strong>{projects.length?"No matching projects":"No projects yet"}</strong><p>{projects.length?"Try another name or project type.":"Start with a client request or try the sample above."}</p></div></div>}
   </section>{signedIn&&<div className="index-invite"><Layers3 size={16}/><Invitation open={join}/></div>}
 </section>;
}
