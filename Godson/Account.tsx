import { ArrowRight, Check, Eye, EyeOff, Loader2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { Field } from "./Controls";
import { apiRequest, SESSION_CHECK_EVENT } from "./api";
import { Landing } from "./Landing";
import { loginHref, nextPath, readPath, type Path } from "./routes";
import { Motif, ThemeToggle, Wordmark } from "./ui";
import "./aurora.css";
import "./landing.css";

export type User = { id: string; handle: string };
type Session = { mode: "team" | "personal"; user: User | null };
export async function request(path: string, method = "GET", body?: unknown) {
  return apiRequest(path, method, body);
}

async function readSession(): Promise<Session> {
  const data = await request("/api/v1/account/session");
  if (!data || (data.mode !== "team" && data.mode !== "personal") ||
      (data.user !== null && (typeof data.user?.id !== "string" || typeof data.user?.handle !== "string"))) {
    throw new Error("The workspace session response could not be read.");
  }
  return data;
}

function AccountSecurity({ user }: { user: User }) {
  const [sessions, setSessions] = useState<any[]>([]),
    [codes, setCodes] = useState<string[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function loadSessions() {
    try {
      setSessions((await request("/api/v1/account/sessions")).sessions || []);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => { void loadSessions(); }, []);
  async function issueCodes(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const password = String(new FormData(form).get("password") || "");
    setBusy(true);
    try {
      const result = await request("/api/v1/account/recovery/codes", "POST", { password });
      setCodes(result.codes || []);
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    try {
      await request("/api/v1/account/password", "POST", values);
      setCodes([]);
      await loadSessions();
      setError("Password changed. Other sessions and recovery codes were revoked.");
    } catch (e) {
      setError(String(e));
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  function downloadCodes() {
    const blob = new Blob(
      [
        `BriefReady recovery codes for ${user.handle}\n\n${codes.join("\n")}\n\nEach code works once. Store this file offline and delete it after saving securely.`,
      ],
      { type: "text/plain" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "briefready-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="account-security-content">
        <h3>Active sessions</h3>
        <div className="choices">
          <button onClick={() => void loadSessions()}>Refresh sessions</button>
          <button
            onClick={async () => {
              try {
                await request("/api/v1/account/sessions/revoke-others", "POST", {});
                await loadSessions();
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            Sign out other sessions
          </button>
        </div>
        <ul>
          {sessions.map((session) => (
            <li key={session.id}>
              <span>
                {session.current ? "This device" : "Other device"} · last active{" "}
                {new Date(session.last_seen).toLocaleString()}
              </span>
              {!session.current && (
                <button
                  onClick={async () => {
                    try {
                      await request(
                        `/api/v1/account/sessions/${encodeURIComponent(session.id)}`,
                        "DELETE",
                      );
                      await loadSessions();
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
        <h3>Recovery codes</h3>
        <p className="sub">
          Codes are shown once. Save them offline; anyone holding a code can reset your password.
        </p>
        <form onSubmit={issueCodes}>
          <Field label="Current password">
            <input
              required
              name="password"
              type="password"
              minLength={12}
              maxLength={128}
              autoComplete="current-password"
            />
          </Field>
          <button disabled={busy}>Issue new recovery codes</button>
        </form>
        {codes.length > 0 && (
          <>
            <pre>{codes.join("\n")}</pre>
            <div className="choices">
              <button onClick={downloadCodes}>Download codes</button>
              <button onClick={() => setCodes([])}>Hide codes</button>
            </div>
          </>
        )}
        <h3>Password</h3>
        <form onSubmit={changePassword}>
          <Field label="Current password">
            <input
              required
              name="current_password"
              type="password"
              minLength={12}
              maxLength={128}
              autoComplete="current-password"
            />
          </Field>
          <Field label="New password (12–128 characters)">
            <input
              required
              name="new_password"
              type="password"
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
            />
          </Field>
          <button disabled={busy}>Change password</button>
        </form>
        {error && <p role="alert">{error}</p>}
    </div>
  );
}

function SecuritySettings({ user }: { user: User }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>Security settings</button>
    <dialog ref={dialog} className="br-dialog account-security" aria-labelledby="security-heading" onClose={() => setOpen(false)}>
      <header><h2 id="security-heading">Security settings</h2>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      {open && <AccountSecurity user={user} />}
    </dialog>
  </>;
}

function Boot({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="br-boot">
      <div>
        <Motif />
        <p role="status">{message}</p>
        {retry && <button onClick={retry}>Try again</button>}
      </div>
    </div>
  );
}

function workspaceHash(value: string): string {
  const clean = value.replace(/^#/, "");
  return clean.includes("/") ? "#" + clean : "#/" + clean.replace(/^\//, "");
}

function AuthPage({
  mode,
  next,
  demo,
  onSignedIn,
  expired = false,
}: {
  mode: "signin" | "signup";
  next: string;
  demo: boolean;
  onSignedIn: (user: User) => void;
  expired?: boolean;
}) {
  const [handle, setHandle] = useState(""),
    [password, setPassword] = useState(""),
    [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const register = mode === "signup";
  const query = [next ? "next=" + encodeURIComponent(next) : "", demo ? "demo=1" : ""]
    .filter(Boolean)
    .join("&");
  function switchMode() {
    location.hash = (register ? "#/login" : "#/register") + (query ? "?" + query : "");
    setError("");
    setNotice("");
    setPassword("");
    setVisible(false);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const signedIn = await request(
        "/api/v1/account/" + (register ? "signup" : "signin"),
        "POST",
        { handle: handle.trim(), password },
      );
      setPassword("");
      onSignedIn(signedIn as User);
      location.hash = workspaceHash(next || "library");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="br-auth">
      <section className="br-auth-art" aria-label="About BriefReady">
        <Wordmark />
        <div className="br-auth-message">
          <span className="br-eyebrow" style={{ color: "#d3c7ec" }}>
            <i style={{ background: "#cbb6ff", boxShadow: "0 0 0 4px rgba(203,182,255,.16)" }} />
            Evidence → decision → delivery
          </span>
          <p className="br-auth-display">From first request to a brief you can defend.</p>
          <p>
            Review the evidence, agree each decision and hand off work with a trace back to the
            client’s own words.
          </p>
          <Motif />
          <ul className="br-auth-points">
            <li>
              <Check size={14} /> Organization isolation and project roles
            </li>
            <li>
              <Check size={14} /> Human approval before any delivery
            </li>
            <li>
              <Check size={14} /> Real exports, honest limits
            </li>
          </ul>
        </div>
        <span style={{ fontSize: 11, color: "#a99cc4" }}>Requirements, evidence and delivery in one workspace.</span>
      </section>
      <section className="br-auth-form-side">
        <div style={{ width: "min(420px,100%)" }}>
          <div className="br-auth-mobile-brand">
            <Wordmark />
          </div>
          <div className="br-auth-card">
            <h1>{register ? "Create your account" : "Sign in"}</h1>
            <p>
              {register
                ? "Choose a handle. Your personal workspace opens with an empty project library."
                : "Open your projects and continue where you left off."}
            </p>
            {!register && (
              <div className="br-auth-demo">
                <strong>{demo ? "Sample workspace" : "Exploring BriefReady?"}</strong>
                <a href="#tour">Explore the sample project</a>
              </div>
            )}
            {expired && <p role="status">Session expired. Sign in again to continue.</p>}
            <form onSubmit={submit}>
              <Field label="Account handle">
                <input
                  required
                  name="handle"
                  aria-describedby={error ? "account-form-error" : undefined}
                  minLength={3}
                  maxLength={48}
                  pattern="[A-Za-z0-9_.\-]+"
                  autoComplete="username"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                />
              </Field>
              <div className="field">
                <label htmlFor="account-password">Password (12 characters or more)</label>
                <div className="br-password">
                  <input
                    required
                    id="account-password"
                    aria-describedby={error ? "account-form-error" : undefined}
                    name="password"
                    type={visible ? "text" : "password"}
                    minLength={12}
                    maxLength={128}
                    autoComplete={register ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="br-password-toggle"
                    aria-label={visible ? "Hide password" : "Show password"}
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              {error && <p id="account-form-error" className="br-auth-error" role="alert">{error}</p>}
              <button className="primary" disabled={busy || !handle.trim() || !password}>
                {busy ? <Loader2 size={16} className="br-spin" aria-hidden="true" /> : null}
                {busy ? (register ? "Creating account…" : "Signing in…") : (register ? "Register" : "Sign in")}
                {!busy && <ArrowRight size={16} aria-hidden="true" />}
              </button>
            </form>
            <button type="button" className="br-auth-switch access-switch" disabled={busy} onClick={switchMode}>
              {register ? "Use existing account" : "Create account"}
            </button>
            {!register && (
              <details className="account-recovery">
                <summary>Reset with a recovery code</summary>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (busy) return;
                    const form = e.currentTarget;
                    const data = Object.fromEntries(new FormData(form));
                    setBusy(true);
                    try {
                      await request("/api/v1/account/recovery/reset", "POST", data);
                      setError("");
                      setNotice(
                        "If the account and recovery code match, the password was reset. Otherwise no change was made.",
                      );
                    } catch (err) {
                      setError(String(err));
                    } finally {
                      form.reset();
                      setBusy(false);
                    }
                  }}
                >
                  <Field label="Account handle">
                    <input
                      name="handle"
                      autoComplete="username"
                      required
                      minLength={3}
                      maxLength={48}
                    />
                  </Field>
                  <Field label="One-time recovery code">
                    <input name="code" required pattern="[A-Fa-f0-9]{32}" autoComplete="off" />
                  </Field>
                  <Field label="New password (12–128 characters)">
                    <input
                      name="new_password"
                      type="password"
                      required
                      minLength={12}
                      maxLength={128}
                      autoComplete="new-password"
                    />
                  </Field>
                  <button className="primary" disabled={busy}>{busy ? "Submitting…" : "Reset password"}</button>
                </form>
              </details>
            )}
            {notice && <p role="status">{notice}</p>}
            <p className="br-auth-back">
              <a href="#/">← Back to the public page</a>
            </p>
          </div>
          <div className="br-auth-meta">
            <ThemeToggle />
            <span>Same-origin sessions · CSRF-protected writes</span>
          </div>
        </div>
      </section>
    </main>
  );
}

export function Account({
  children,
}: {
  children: (u: User | null, controls: React.ReactNode) => React.ReactNode;
}) {
  const [state, set] = useState<Session | null>(null),
    [path, setPath] = useState<Path>(readPath),
    [error, fail] = useState(""),
    [signOutError, setSignOutError] = useState(""),
    [expired, setExpired] = useState(false);
  const check = useRef(false);
  const checkedUser = state?.user;
  useEffect(() => {
    if (!checkedUser) return;
    let active = true;
    const revalidate = async () => {
      if (check.current) return;
      check.current = true;
      try {
        const session = await readSession();
        if (active && session.user?.id !== checkedUser.id) {
          setExpired(!session.user);
          set(session);
          const current = readPath();
          if (!session.user && current.view === "workspace") {
            const next = nextPath(current);
            location.replace(loginHref(next));
          }
        }
      } catch {
        // A network failure does not establish that the session ended.
      } finally {
        check.current = false;
      }
    };
    window.addEventListener(SESSION_CHECK_EVENT, revalidate);
    window.addEventListener("focus", revalidate);
    return () => {
      active = false;
      window.removeEventListener(SESSION_CHECK_EVENT, revalidate);
      window.removeEventListener("focus", revalidate);
    };
  }, [checkedUser]);

  function load() {
    fail("");
    return readSession()
      .then(set)
      .catch((e) => fail(e.message));
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    const fn = () => setPath(readPath());
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);
  if (!state && path.view === "landing") return <Landing signedIn={false} />;
  if (!state) return <Boot message={error || "Opening workspace…"} retry={error ? load : undefined} />;
  const user = state.user,
    authenticated = Boolean(user) || state.mode === "personal";
  const signIn = (signedIn: User) => { setExpired(false); set({ mode: state.mode, user: signedIn }); };
  if (authenticated) {
    if (path.view === "workspace") {
      const controls = user ? (
        <div className="accountbar">
          <span>{user.handle}</span>
          <SecuritySettings user={user} />
          <button
            onClick={async () => {
              try {
                await request("/api/v1/account/signout", "POST", {});
                set({ mode: state.mode, user: null });
                location.hash = "#/login";
              } catch (e) {
                setSignOutError(String(e));
              }
            }}
          >
            Sign out
          </button>
          {signOutError}
        </div>
      ) : null;
      return <>{children(user, controls)}</>;
    }
    if (path.view === "landing") {
      return <Landing signedIn />;
    }
    const target = path.view === "login" || path.view === "register" ? path.next : "";
    return <Redirect to={workspaceHash(target || "library")} />;
  }
  if (path.view === "landing") return <Landing signedIn={false} />;
  if (path.view === "login" || path.view === "register") {
    return (
      <AuthPage
        mode={path.view === "register" ? "signup" : "signin"}
        next={path.next}
        demo={path.demo}
        expired={expired}
        key={path.view}
        onSignedIn={signIn}
      />
    );
  }
  if (path.view !== "workspace") return <Redirect to="#/library" />;
  const next = nextPath(path);
  return (
    <>
      <Redirect to={loginHref(next)} />
      <AuthPage mode="signin" next={next} demo={false} expired={expired} onSignedIn={signIn} />
    </>
  );
}

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    location.replace(to.startsWith("#") ? to : "#" + to);
  }, [to]);
  return <Boot message="Opening your workspace…" />;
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
            const r = await request("/api/v1/account/join", "POST", { invitation: code });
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

export function OrganizationInvitation({ joined }: { joined: (organizationId: string) => void }) {
  const [code, set] = useState(""),
    [err, fail] = useState("");
  return (
    <details>
      <summary>Join an organization</summary>
      <Field label="Organization invitation code">
        <input value={code} onChange={(e) => set(e.target.value)} autoComplete="off" />
      </Field>
      <button
        disabled={!code.trim()}
        onClick={async () => {
          try {
            const result = await request("/api/v1/account/join-organization", "POST", {
              invitation: code.trim(),
            });
            set("");
            fail("");
            joined(result.organization_id);
          } catch (e) {
            fail(String(e));
          }
        }}
      >
        Accept organization invitation
      </button>
      {err && <p role="alert">{err}</p>}
    </details>
  );
}
