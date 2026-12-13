import { Layers3, ArrowRight } from "lucide-react";
import { Wireframe } from "./Wireframe";
import React, { useEffect, useState } from "react";
import { Field } from "./Controls";
export type User = { id: string; handle: string };
let sessionCsrfToken: string | null = null;
export async function request(path: string, method = "GET", body?: unknown) {
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
  const publicCredentials = /^\/api\/v1\/account\/(signup|signin)$/.test(path);
  let csrfHeader: Record<string, string> = {};
  if (unsafe && !publicCredentials) {
    if (!sessionCsrfToken) {
      const tokenResponse = await fetch("/api/v1/account/csrf", { credentials: "same-origin", cache: "no-store" });
      const tokenData = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok || typeof tokenData.token !== "string") throw Error("Your session security token is unavailable. Sign in again.");
      sessionCsrfToken = tokenData.token;
    }
    csrfHeader = { "X-CSRF-Token": sessionCsrfToken! };
  }
  const r = await fetch(path, {
    method,
    headers:
      body === undefined ? csrfHeader : { "Content-Type": "application/json", ...csrfHeader },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : data.error?.message ||
            "The request could not be completed. Check the fields and try again.",
    );
  if (/^\/api\/v1\/account\/(signup|signin|signout)$/.test(path)) sessionCsrfToken = null;
  return data;
}
function AccountSecurity({user}:{user:User}){
  const [sessions,setSessions]=useState<any[]>([]),[codes,setCodes]=useState<string[]>([]),[error,setError]=useState("");
  async function loadSessions(){try{setSessions((await request("/api/v1/account/sessions")).sessions||[]);setError("")}catch(e){setError(String(e))}}
  async function issueCodes(){const password=window.prompt("Re-enter your password to issue one-time recovery codes.");if(!password)return;try{const result=await request("/api/v1/account/recovery/codes","POST",{password});setCodes(result.codes||[]);setError("")}catch(e){setError(String(e))}}
  function downloadCodes(){const blob=new Blob([`BriefReady recovery codes for ${user.handle}\n\n${codes.join("\n")}\n\nEach code works once. Store this file offline and delete it after saving securely.`],{type:"text/plain"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="briefready-recovery-codes.txt";a.click();URL.revokeObjectURL(url)}
  return <details className="account-security" onToggle={e=>{if((e.currentTarget as HTMLDetailsElement).open)void loadSessions()}}><summary>Security settings</summary>
    <div><h3>Active sessions</h3><button onClick={()=>void loadSessions()}>Refresh sessions</button><button onClick={async()=>{try{await request("/api/v1/account/sessions/revoke-others","POST",{});await loadSessions()}catch(e){setError(String(e))}}}>Sign out other sessions</button>
      <ul>{sessions.map(session=><li key={session.id}><span>{session.current?"This device":"Other device"} · last active {new Date(session.last_seen).toLocaleString()}</span>{!session.current&&<button onClick={async()=>{try{await request(`/api/v1/account/sessions/${encodeURIComponent(session.id)}`,"DELETE");await loadSessions()}catch(e){setError(String(e))}}}>Revoke</button>}</li>)}</ul>
      <h3>Recovery codes</h3><p>Codes are shown once. Save them offline; anyone holding a code can reset your password.</p><button onClick={()=>void issueCodes()}>Issue new recovery codes</button>{codes.length>0&&<><pre>{codes.join("\n")}</pre><button onClick={downloadCodes}>Download codes</button><button onClick={()=>setCodes([])}>Hide codes</button></>}
      <h3>Password</h3><button onClick={async()=>{const current=window.prompt("Current password");if(!current)return;const next=window.prompt("New password (12–128 characters)");if(!next)return;try{await request("/api/v1/account/password","POST",{current_password:current,new_password:next});setError("Password changed; other sessions were revoked.");await loadSessions()}catch(e){setError(String(e))}}}>Change password</button>
      {error&&<p role="alert">{error}</p>}
    </div>
  </details>;
}
export function Account({
  children,
}: {
  children: (u: User | null, controls: React.ReactNode) => React.ReactNode;
}) {
  const [state, set] = useState<{ mode: string; user: User | null } | null>(
      null,
    ),
    [register, toggle] = useState(false),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  function load() {
    return request("/api/v1/account/session")
      .then(set)
      .catch((e) => fail(e.message));
  }
  useEffect(() => {
    void load();
  }, []);
  if (!state)
    return (
      <main>
        <p role="status">{error || "Opening workspace…"}</p>
        {error && <button onClick={load}>Retry</button>}
      </main>
    );
  if (state.mode === "personal" || state.user)
    return (
      children(state.user, state.user && (
          <div className="accountbar">
            <span>{state.user.handle}</span>
            <AccountSecurity user={state.user}/>
            <button
              onClick={async () => {
                try {
                  await request("/api/v1/account/signout", "POST");
                  location.hash = "/library";
                  location.reload();
                } catch (e) {
                  fail(String(e));
                }
              }}
            >
              Sign out
            </button>
            {error}
          </div>
        ))
    );
  return (
    <main className="access-shell night-access">
      <section className="access-cover">
        <h1 className="access-brand"><Layers3 aria-hidden="true"/>BriefReady<span>.</span></h1>
        <div className="cover-art"><Wireframe variant={register?"register":"login"}/></div>
        <div className="cover-caption"><p>From first request<br/>to final brief.</p><span>Gather evidence, resolve decisions, and hand off a build-ready specification.</span></div>
      </section>
      <section className="access-form">
      <h2>{register ? "Create an account" : "Sign in"}</h2><p>{register ? "Choose a handle for your project workspace." : "Open your projects and continue where you left off."}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          wait(true);
          fail("");
          try {
            const user = await request(
              "/api/v1/account/" + (register ? "signup" : "signin"),
              "POST",
              Object.fromEntries(f),
            );
            set({ ...state, user });
          } catch (e) {
            fail(String(e));
          } finally {
            wait(false);
          }
        }}
      >
        <Field label="Account handle">
          <input
            required
            name="handle"
            minLength={3}
            maxLength={48}
            pattern="[A-Za-z0-9_.\-]+"
            autoComplete="username"
          />
        </Field>
        <Field label="Password (12 characters or more)">
          <input
            required
            name="password"
            type="password"
            minLength={12}
            maxLength={128}
            autoComplete={register ? "new-password" : "current-password"}
          />
        </Field>
        <button className="primary" disabled={busy}>
          {register ? "Register" : "Sign in"} <ArrowRight size={17} aria-hidden="true"/>
        </button>
      </form>
      <button className="access-switch" onClick={() => toggle(!register)}>
        {register ? "Use existing account" : "Create account"}
      </button>
      {!register&&<details className="account-recovery"><summary>Reset with a recovery code</summary><form onSubmit={async(e)=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));try{await request("/api/v1/account/recovery/reset","POST",data);fail("If the account and recovery code match, the password was reset. Otherwise no change was made.")}catch(err){fail(String(err))}}}>
        <Field label="Account handle"><input name="handle" autoComplete="username" required minLength={3} maxLength={48}/></Field>
        <Field label="One-time recovery code"><input name="code" required pattern="[A-Fa-f0-9]{32}" autoComplete="off"/></Field>
        <Field label="New password (12–128 characters)"><input name="new_password" type="password" required minLength={12} maxLength={128} autoComplete="new-password"/></Field>
        <button className="primary">Reset password</button>
      </form></details>}
      {error && <p role="alert">{error}</p>}
      </section></main>
  );
}
export function Invitation({ open }: { open: (t: string) => void }) {
  const [code, set] = useState(""),
    [err, fail] = useState("");
  return (
    <details>
      <summary>Join an invited project</summary>
      <Field label="Invitation code">
        <input value={code} onChange={(e) => set(e.target.value)} />
      </Field>
      <button
        disabled={!code.trim()}
        onClick={async () => {
          try {
            const r = await request("/api/v1/account/join", "POST", {
              invitation: code,
            });
            open(r.token);
          } catch (e) {
            fail(String(e));
          }
        }}
      >
        Accept invitation
      </button>
      {err && <p role="alert">{err}</p>}
    </details>
  );
}

export function OrganizationInvitation({ joined }: { joined: () => void }) {
  const [code, set] = useState(""),
    [err, fail] = useState("");
  return (
    <details>
      <summary>Join an organization</summary>
      <Field label="Organization invitation code">
        <input value={code} onChange={(e) => set(e.target.value)} autoComplete="off" />
      </Field>
      <button disabled={!code.trim()} onClick={async () => {
        try {
          await request("/api/v1/account/join-organization", "POST", { invitation: code.trim() });
          set(""); fail(""); joined();
        } catch (e) { fail(String(e)); }
      }}>Accept organization invitation</button>
      {err && <p role="alert">{err}</p>}
    </details>
  );
}
