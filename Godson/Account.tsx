import { Layers3, ArrowRight } from "lucide-react";
import { Wireframe } from "./Wireframe";
import React, { useEffect, useState } from "react";
import { Field } from "./Controls";
export type User = { id: string; handle: string };
export async function request(path: string, method = "GET", body?: unknown) {
  const r = await fetch(path, {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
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
  return data;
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
