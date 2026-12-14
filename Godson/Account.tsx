import { ArrowRight, Check, Eye, EyeOff, Loader2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { Field } from "./Controls";
import { apiRequest, SESSION_CHECK_EVENT } from "./api";
import { Landing } from "./Landing";
import { loginHref, nextPath, readPath, type Path } from "./routes";
import { Motif, ThemeToggle, Wordmark } from "./ui";
import { Atmosphere, Brand, MotionToggle, Trail } from "./redline/primitives";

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
  onSignedIn: (user: User, destination: string) => void;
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
      onSignedIn(signedIn as User, workspaceHash(next || "library"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section className="auth-form">
        <a href="#/" aria-label="BriefReady home"><Brand /></a>
        <ThemeToggle className="auth-toggle" />
        <div className="auth-center">
          <div className="eyebrow"><i /> YOUR WORKSPACE</div>
          <h1>{register ? "Start with clarity." : "Welcome back."}</h1>
          <p>{register ? "Create your BriefReady account." : "Continue from request to decision."}</p>
          {!register && <div className="demo-box">
            <div><b>Explore a sample project</b><small>The demo opens a read-only storefront project.</small></div>
            <button type="button" className="btn secondary" disabled={busy} onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const account = await request("/api/v1/account/demo", "POST", {});
                onSignedIn(account, workspaceHash(account.project + "/analysis"));
              } catch (error) {
                setError(error instanceof Error ? error.message : "Unable to open the demo.");
              } finally {
                setBusy(false);
              }
            }}>Use demo account</button>
            <a className="demo-walkthrough" href="#sample">Read-only walkthrough</a>
          </div>}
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
                <div className="password">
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
                    className="icon-btn"
                    aria-label={visible ? "Hide password" : "Show password"}
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              {error && <p id="account-form-error" className="error" role="alert">{error}</p>}
              <button className="btn primary large full" disabled={busy || !handle.trim() || !password}>
                {busy ? <Loader2 size={16} className="br-spin" aria-hidden="true" /> : null}
                {busy ? (register ? "Creating account…" : "Signing in…") : (register ? "Register" : "Sign in")}
                {!busy && <ArrowRight size={16} aria-hidden="true" />}
              </button>
            </form>
            <p className="auth-switch">
              {register ? "Already have an account?" : "New to BriefReady?"}{" "}
              <button type="button" className="access-switch" disabled={busy} onClick={switchMode}>
                {register ? "Sign in" : "Create account"}
              </button>
            </p>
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
                  <button className="btn primary" disabled={busy}>{busy ? "Submitting…" : "Reset password"}</button>
                </form>
              </details>
            )}
            {notice && <p role="status">{notice}</p>}
        </div>
        <div className="auth-bottom">
          <a className="back-link" href="#/">← Back to home</a>
          <MotionToggle />
        </div>
      </section>
      <section className="auth-art" aria-label="About BriefReady">
        <Atmosphere kind="auth" />
        <span className="mono">BR / WORKSPACE</span>
        <div className="auth-art-text">Make<br />the work<br /><em>clear.</em></div>
        <Trail />
        <span className="mono">EVIDENCE / DECISION / DELIVERY</span>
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
  const signIn = (signedIn: User, destination: string) => {
    location.hash = destination;
    setPath(readPath());
    setExpired(false);
    set({ mode: state.mode, user: signedIn });
  };
  if (authenticated) {
    if (path.view === "workspace") {
      const controls = user ? (
        <div className="accountbar">
          <span>{user.handle}</span>
          {user.id !== "briefready-public-demo-v1" && <SecuritySettings user={user} />}
          <button
            onClick={async () => {
              try {
                await request("/api/v1/account/signout", "POST", {});
                location.hash = "#/login";
                setPath(readPath());
                set({ mode: state.mode, user: null });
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
