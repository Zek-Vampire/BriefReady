import React, {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";

type Job = {
  state: "ready" | "staged" | "active";
  owner: string; checksum: string; csrf: string; organization: string | null;
  created: string; records: number; projects: number; size: number;
};

async function post(path: string, body: object): Promise<Job> {
  const response = await fetch(path, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || "Recovery unavailable. Refresh to check the current state.");
  return data;
}

function RestoreConsole() {
  const [job,setJob] = useState<Job>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  useEffect(() => {void post("/status",{}).then(setJob).catch(e=>setError(String(e)))}, []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!job || busy || job.state==="active") return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    form.reset();
    setBusy(true);
    setError("");
    try {
      await post(job.state==="ready"?"/stage":"/activate",{
        csrf:job.csrf,checksum:job.checksum,organization:job.organization,
        password:fields.get("password"),confirm:fields.has("confirm")
      });
      setJob(await post("/status",{}));
    } catch(e) {setError(String(e))} finally {setBusy(false)}
  }
  return <article>
    <p>BriefReady · Local recovery</p>
    <h1>{job?.state==="active"?"Workspace activated":job?.state==="staged"?"Review staged workspace":"Restore a workspace"}</h1>
    {error && <p role="alert">{error}</p>}
    {job && <>
      <p>Snapshot from {job.created} · {job.projects} projects · {job.records} records · {job.size} bytes</p>
      <p>Manifest SHA-256 <code>{job.checksum}</code></p>
      {job.organization && <p>Destination <code>{job.organization}</code></p>}
      {job.state==="active"?<p>Close the console and restart your local Worker to open the workspace.</p>:
      <form onSubmit={submit}>
        <p>Only {job.owner} receives access. Historical memberships stay inactive. AI is disabled.</p>
        <label><input name="confirm" type="checkbox" required/>{job.state==="ready"?"Create a new, isolated workspace and leave existing projects unchanged.":"I verified the destination and checksum. Make this workspace visible."}</label>
        <p><label>Owner password <input name="password" required type="password" minLength={12} maxLength={128} autoComplete="current-password"/></label></p>
        <button disabled={busy}>{busy?"Checking…":job.state==="ready"?"Stage workspace":"Activate workspace"}</button>
        <p>Close this window to stop. Staged workspaces remain hidden until activation.</p>
      </form>}
    </>}
  </article>
}

createRoot(document.querySelector("main")!).render(<RestoreConsole/>);
