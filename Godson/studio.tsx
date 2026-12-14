import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Archive,
  ArrowRight,
  AudioLines,
  CheckCheck,
  ChevronRight,
  Files,
  FileText,
  FolderOpen,
  GitBranch,
  History as HistoryIcon,
  Layers3,
  Menu,
  MessageSquare,
  NotebookPen,
  Plus,
  ScanLine,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  api,
  compile,
  Project,
  Row,
  Mutate,
  checks,
} from "../Anushree/compiler";
import { Assistant, Recommendation, Turn } from "./Assistant";

import { Evidence } from "./Evidence";
import { Sources } from "./Sources";
import { Intelligence } from "./Intelligence";
import { Clarify } from "./Clarify";
import { Registers } from "./Registers";
import { Badge, Empty, Field, Pick } from "./Controls";
import "./studio.css";
import "./workspace.css";
import "./folio.css";
import "./desk.css";
import "./night.css";
import "./aurora.css";
import "./aurora-refinement.css";
import { ProjectLibrary } from "./ProjectLibrary";
import { Account, User, request } from "./Account";
import { Motif, ThemeToggle, Wordmark } from "./ui";
import { readPath, type Page } from "./routes";
const History = lazy(() =>
  import("./History").then((m) => ({ default: m.History })),
);
const Planning = lazy(() =>
  import("./Planning").then((m) => ({ default: m.Planning })),
);
const Draft = lazy(() =>
  import("../Anushree/Draft").then((m) => ({ default: m.Draft })),
);
const Workbench = lazy(() =>
  import("./Workbench").then((m) => ({ default: m.Workbench })),
);

const destinations = [
  ["library", "Project library", FolderOpen],
  ["new", "New project", NotebookPen],
  ["analysis", "Evidence explorer", ScanLine],
  ["sources", "Source library", Files],
  ["intelligence", "Intelligence", ShieldAlert],
  ["assistant", "Project assistant", MessageSquare],
  ["clarify", "Clarification", GitBranch],
  ["scope", "Scope decisions", Archive],
  ["planning", "Deliverables", Layers3],
  ["acceptance", "Acceptance", CheckCheck],
  ["brief", "Compiled brief", FileText],
  ["history", "Project history", HistoryIcon],
  ["workbench", "Project workbench", Layers3],
] as const;
const groups: { label: string; keys: Page[] }[] = [
  { label: "Workspace", keys: ["library", "new"] },
  { label: "Understand", keys: ["analysis", "sources", "intelligence"] },
  { label: "Decide", keys: ["assistant", "clarify", "scope"] },
  { label: "Deliver", keys: ["planning", "acceptance", "brief", "workbench"] },
  { label: "Review", keys: ["history"] },
];
const types = [
  "Detect automatically",
  "Website",
  "E-commerce",
  "Web application",
  "Mobile app",
  "SaaS",
  "Client portal",
  "Dashboard",
  "Landing page",
  "API",
];
const examples = [
  [
    "Storefront",
    "We want a modern website for our ceramics studio. Customers should browse the catalogue and buy online. We have product photos and want to launch quickly.",
  ],
  [
    "Client portal",
    "Clients should sign in to a portal and review documents. We supply the content. We might introduce notifications later.",
  ],
  [
    "Campaign",
    "Build a landing page for our summer campaign. Marketing owns the copy. We need approval before launch.",
  ],
];
type Summary = Pick<
  Project,
  "name" | "project_type" | "token" | "updated" | "readiness"
> & { open: number };
function recent(): Summary[] {
  try {
    return JSON.parse(localStorage.getItem("br-library") || "[]");
  } catch {
    return [];
  }
}
function route() {
  const path = readPath();
  return path.view === "workspace"
    ? { token: path.token, page: path.page }
    : { token: "", page: "library" as Page };
}
function go(page: Page | string, token = "") {
  location.hash = token + "/" + page;
}
class WorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: boolean }
> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidCatch(error: Error) {
    console.error("BriefReady view failed", error);
  }
  render() {
    if (this.state.error)
      return (
        <section role="alert" className="panel">
          <h2>This view could not load</h2>
          <p>Your project is still saved. Reload this view or return to the project library.</p>
          <div className="choices">
            <button onClick={() => this.setState({ error: false })}>Try again</button>
            <button
              onClick={() => {
                this.setState({ error: false });
                go("library");
              }}
            >
              Project library
            </button>
          </div>
        </section>
      );
    return this.props.children;
  }
}
function App({ user, controls }: { user: User | null; controls: React.ReactNode }) {
  const [path, setPath] = useState(route),
    [p, setProject] = useState<Project | null>(null),
    [projects, setProjects] = useState<Summary[]>(() => (user ? [] : recent()));
  useEffect(() => {
    if (user)
      request("/api/v1/account/projects")
        .then(setProjects)
        .catch((e) => fail(e.message));
  }, [user, path.page]);
  const [showMenu, menu] = useState(false);
  const [source, setSource] = useState(""),
    [name, rename] = useState(""),
    [type, choose] = useState(types[0]),
    [ai, useAI] = useState(true);
  const [createInOrganization, setCreateInOrganization] = useState("");
  const [id, select] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [notice, notify] = useState(""),
    [pending, setPending] = useState<string | null>(null);
  const current = useRef<Project | null>(null),
    work = useRef(false);
  const accept = useCallback((project: Project) => {
    current.current = project;
    setProject(project);
    const info = {
      name: project.name,
      project_type: project.project_type,
      token: project.token,
      updated: project.updated,
      readiness: project.readiness,
      open: project.queue.length,
      organization_id: (project as any).organization_id,
    };
    if (user) {
      setProjects((old) => [info, ...old.filter((x) => x.token !== project.token)]);
      return;
    }
    const next = [info, ...recent().filter((x) => x.token !== project.token)];
    localStorage.setItem("br-library", JSON.stringify(next));
    setProjects(next);
  }, []);
  useEffect(() => {
    const fn = () => {
      setPath(route());
      menu(false);
      fail("");
      notify("");
    };
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);
  useEffect(() => {
    if (!showMenu) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") menu(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [showMenu]);
  useEffect(() => {
    let live = true;
    if (path.token && path.token !== current.current?.token) {
      setProject(null);
      api("/" + path.token)
        .then((x) => {
          if (live) accept(x);
        })
        .catch((e) => {
          if (!live) return;
          // A failed load leaves us holding nothing. Without this the ref below still looks
          // like the previously opened project, so returning to that token skips the fetch
          // and the page stays on "Opening project…" until a full reload. Phase 1.5 fix.
          current.current = null;
          fail(e.message);
        });
    }
    return () => {
      live = false;
    };
  }, [path.token, accept]);
  const page = path.page,
    token = p?.token || "";
  async function run(fn: () => Promise<void>) {
    if (work.current) return false;
    work.current = true;
    wait(true);
    fail("");
    notify("");
    try {
      await fn();
      return true;
    } catch (e) {
      fail(e instanceof Error ? e.message : "Request failed. Please retry.");
      return false;
    } finally {
      work.current = false;
      wait(false);
    }
  }
  const act: Mutate = (action, key = "", value = "", fields = {}) =>
    run(async () => {
      const project = current.current!;
      const result = await api(
        "/" + project.token + "/work/" + action,
        "POST",
        { revision: project.revision, key, value, fields },
      );
      if (action === "restore")
        localStorage.removeItem("br-draft-" + (user ? user.id + "-" : "") + project.token);
      accept(result);
      if (action !== "draft") notify("Project saved.");
    });
  async function fetchTurn(project: Project, message: string) {
    setPending(message);
    try {
      await api("/" + project.token + "/assistant", "POST", { message });
      accept(await api("/" + project.token));
    } finally {
      setPending(null);
    }
  }
  function analyse() {
    void run(async () => {
      const result: Project = await api("", "POST", {
        name,
        source,
        project_type: type === types[0] ? "" : type,
        use_groq: ai,
        allow_local_fallback: true,
        ...(createInOrganization ? { organization_id: createInOrganization } : {}),
      });
      accept(result);
      select("");
      go(result.use_groq ? "assistant" : "analysis", result.token);
      if (result.use_groq) await fetchTurn(result, "");
    });
  }
  async function approve(
    row: Row,
    answer: string,
    owner: string,
    origin = "Human approval",
  ) {
    return run(async () => {
      const result = await api("/" + token + "/" + row.id, "PUT", {
        answer,
        owner,
        origin,
        revision: p!.revision,
      });
      accept(result);
      select(result.queue[0] || "");
      notify("Decision approved.");
    });
  }
  function proposal(rec: Recommendation) {
    const row = p?.rows.find((r) => r.id === rec.topic);
    if (
      row &&
      (!row.answer || window.confirm("Replace the previously agreed wording?"))
    )
      void approve(row, rec.proposal, row.owner, "AI suggestion");
  }
  const title = destinations.find((d) => d[0] === page)![1],
    projectView = !["new", "library"].includes(page);
  const turns: Turn[] =
    p?.transcript.map((t) => ({ message: t.user, ...t.assistant })) || [];
  const review = (key: string) => {
    select(key);
    go("clarify", token);
  };
  return (
    <>
      <a
        className="skip br-skip"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <div className="br-app">
        <div className="br-shell">
          {showMenu && (
            <button
              className="br-scrim"
              aria-label="Close navigation"
              onClick={() => menu(false)}
            />
          )}
          <aside
            id="br-rail"
            className={"br-rail" + (showMenu ? " is-open" : "")}
            aria-label="Workspace navigation"
          >
            <div className="br-rail-head">
              <a href="#/library" aria-label="BriefReady project library">
                <Wordmark />
              </a>
              <button
                className="br-rail-close"
                aria-label="Close navigation"
                onClick={() => menu(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="br-context">
              <span>{p ? "Open project" : "Workspace"}</span>
              <strong>{p?.name || "Project library"}</strong>
              <small>
                {p
                  ? p.use_groq
                    ? "AI-assisted analysis"
                    : "Local analysis"
                  : "Requests, decisions and handoffs"}
              </small>
            </div>
            <nav className="br-rail-nav">
              {groups.map((group) => (
                <div className="br-rail-group" key={group.label}>
                  <span>{group.label}</span>
                  {group.keys.map((key) => {
                    const item = destinations.find((d) => d[0] === key)!;
                    const Icon = item[2];
                    return (
                      <button
                        key={key}
                        aria-current={key === page ? "page" : undefined}
                        disabled={busy || (projectView && !p)}
                        onClick={() => {
                          menu(false);
                          go(key, key === "library" || key === "new" ? "" : token);
                        }}
                      >
                        <Icon size={15} />
                        {item[1]}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="br-rail-foot">
              <ThemeToggle />
              {controls || <span className="br-personal">Personal workspace</span>}
            </div>
          </aside>
          <div className="br-workspace">
            <header className="br-topbar">
              <button
                className="br-menu"
                aria-label="Open navigation"
                aria-expanded={showMenu}
                aria-controls="br-rail"
                onClick={() => menu(true)}
              >
                <Menu size={18} />
              </button>
              <div className="br-crumbs">
                <span>BriefReady</span>
                <ChevronRight size={13} />
                <strong>{p?.name || title}</strong>
                {p && (
                  <>
                    <ChevronRight size={13} />
                    <span>{title}</span>
                  </>
                )}
              </div>
              <div className="br-top-actions">
                <span className="br-ai-state">
                  <i />
                  {p ? (p.use_groq ? "AI assisted" : "Local analysis") : "Workspace ready"}
                </span>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => go("new")}
                >
                  <Plus size={15} /> <span className="br-new-label">New project</span>
                </button>
              </div>
            </header>
            <main id="main-content" className="br-main" tabIndex={-1}>
              {error && (
                <p className="alert" role="alert">
                  {error}{" "}
                  {page === "new" && ai
                    ? "You can uncheck Groq and analyse locally."
                    : ""}
                </p>
              )}
              <div className="notices" role="status">
                {busy
                  ? pending !== null
                    ? "Preparing recommendations…"
                    : "Saving or loading project…"
                  : notice}
              </div>
              {!projectView ? (
                <>
                  {page === "library" ? (
                    <ProjectLibrary
                      projects={projects}
                      signedIn={!!user}
                      userId={user?.id ?? null}
                      samples={examples}
                      open={(id) => go("analysis", id)}
                      join={(id) => go("workbench", id)}
                      start={(sample, organization) => {
                        if (sample) setSource(sample);
                        setCreateInOrganization(organization || "");
                        go("new");
                      }}
                    />
                  ) : (
                    <div className="intake-desk">
                      <div className="desk-title">
                        <div>
                          <span className="kicker">New project</span>
                          <h1>Start with the client’s words</h1>
                          <p className="sub">
                            Capture the original request, then review every interpretation
                            before it enters scope.
                          </p>
                        </div>
                        <Motif />
                      </div>
                      <div className="layout">
                        <section className="panel">
                          <div className="sectionIcon">
                            <NotebookPen />
                          </div>
                          <h2>Capture the request</h2>
                          <p className="sub">
                            Start with the client’s original wording. You’ll review each
                            decision before it enters scope.
                          </p>
                          <div className="fields">
                            <Field label="Project name (optional)">
                              <input
                                maxLength={100}
                                value={name}
                                onChange={(e) => rename(e.target.value)}
                                placeholder="e.g. Studio storefront"
                              />
                            </Field>
                            <Pick
                              label="Project type"
                              value={type}
                              options={types}
                              onChange={choose}
                            />
                          </div>
                          <Field label="Client request (required)">
                            <textarea
                              value={source}
                              maxLength={8000}
                              onChange={(e) => setSource(e.target.value)}
                              placeholder="What would your client like to build?"
                            />
                          </Field>
                          <div className="fieldmeta">
                            <span>Remove private details before analysis.</span>
                            <span>{source.length} / 8000</span>
                          </div>
                          <div className="examples">
                            <span>Try a sample</span>
                            {examples.map(([n, s]) => (
                              <button key={n} onClick={() => setSource(s)}>
                                {n}
                              </button>
                            ))}
                          </div>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={ai}
                              onChange={(e) => useAI(e.target.checked)}
                            />{" "}
                            Use Groq for this project
                          </label>
                          <p className="risk">
                            {ai
                              ? "Groq receives the request, relevant decisions and recent chat. Local analysis is available if Groq cannot respond."
                              : "Analysis stays on this server. Local rules suggest topics to clarify."}
                          </p>
                          <button
                            className="primary"
                            disabled={busy || !source.trim()}
                            onClick={analyse}
                          >
                            {busy
                              ? "Starting…"
                              : ai
                                ? "Start AI conversation"
                                : "Analyse request"}
                            <ArrowRight size={16} />
                          </button>
                        </section>
                        <aside className="panel guidecard">
                          <span className="kicker">The path</span>
                          <h2>From request to brief</h2>
                          {[
                            "Capture the client’s words",
                            "Inspect the evidence",
                            "Resolve scope decisions",
                            "Compile the handoff",
                          ].map((s, i) => (
                            <div className="stage" key={s}>
                              <span>0{i + 1}</span>
                              {s}
                            </div>
                          ))}
                          <figure className="br-intake-art">
                            <img
                              src="/aurora-layers.jpg"
                              alt=""
                              loading="lazy"
                              width="1100"
                              height="818"
                            />
                            <figcaption>
                              Evidence → decision → delivery. One thread stays visible.
                            </figcaption>
                          </figure>
                        </aside>
                      </div>
                    </div>
                  )}
                </>
              ) : p ? (
                <>
                  <section className="br-page-head" key={page}>
                    <div>
                      <span className="kicker">
                        {p.project_type || "Project"} /{" "}
                        {p.use_groq ? "Groq assisted" : "Local analysis"}
                      </span>
                      <h1>{title}</h1>
                      <p>{p.name}</p>
                    </div>
                    <Motif />
                    <div className="br-page-head-side">
                      <div className="score">
                        <strong>{p.readiness}%</strong>
                        <small>Decisions approved</small>
                        <progress
                          value={p.readiness}
                          max={100}
                          aria-label="Decisions approved"
                        />
                      </div>
                    </div>
                  </section>
                  <fieldset
                    disabled={busy && page !== "assistant" && page !== "brief"}
                    className="pagepanel"
                    key={p.token + page}
                  >
                    <WorkspaceErrorBoundary key={p.token + page}>
                      <Suspense fallback={<p role="status">Loading workspace…</p>}>
                        {page === "analysis" && (
                          <>
                            {p.warning && (
                              <p role="status" className="empty">
                                {p.warning}
                              </p>
                            )}
                            {p.records.some(
                              (e) => e.kind === "Conflict" && e.state === "Proposed",
                            ) && (
                              <button
                                className="conflict-link"
                                onClick={() => go("scope", token)}
                              >
                                Review potential contradictions in scope decisions
                              </button>
                            )}
                            <Evidence p={p} act={act} onReview={review} />
                            <button
                              className="primary"
                              style={{ marginTop: 14 }}
                              onClick={() => review(p.queue[0])}
                            >
                              Review decisions
                            </button>
                          </>
                        )}
                        {page === "workbench" && (
                          <Workbench
                            p={p}
                            onChanged={() => {
                              void api("/" + token).then(accept);
                            }}
                          />
                        )}
                        {page === "sources" && <Sources token={token} project={p} />}
                        {page === "intelligence" && (
                          <Intelligence
                            p={p}
                            openEvidence={() => go("analysis", token)}
                          />
                        )}
                        {page === "assistant" && (
                          <>
                            {p.use_groq ? (
                              <Assistant
                                project={p}
                                turns={turns}
                                pending={pending}
                                busy={busy}
                                send={(msg) => run(() => fetchTurn(p, msg))}
                                approve={proposal}
                                reject={(rec) =>
                                  void act("entry", "", rec.proposal, {
                                    kind: "AI suggestion",
                                    reason: rec.reason,
                                    state: "Rejected",
                                    related: rec.topic,
                                  })
                                }
                              />
                            ) : (
                              <Empty>
                                This project uses local analysis. Review suggested
                                interpretations in Clarification.
                              </Empty>
                            )}
                            <button onClick={() => review(p.queue[0])}>
                              Review decisions
                            </button>
                          </>
                        )}
                        {page === "clarify" && (
                          <Clarify
                            p={p}
                            act={act}
                            id={id}
                            select={select}
                            approve={approve}
                            finish={() => go("brief", token)}
                          />
                        )}
                        {page === "scope" && (
                          <>
                            <details>
                              <summary>
                                Decision register · {p.allRows.length}
                              </summary>
                              {p.allRows.map((r) => (
                                <p key={r.id}>
                                  <b>{r.title}</b> · {r.lifecycle} · {r.phase} ·{" "}
                                  {r.owner || "Owner TBC"}
                                  <br />
                                  {r.answer || r.evidence || r.question}
                                </p>
                              ))}
                            </details>
                            <Registers
                              p={p}
                              act={act}
                              kinds={[
                                "Assumption",
                                "Exclusion",
                                "Constraint",
                                "Conflict",
                                "AI suggestion",
                              ]}
                            />
                          </>
                        )}
                        {page === "planning" && (
                          <Planning p={p} act={act} acceptance={false} />
                        )}
                        {page === "acceptance" && (
                          <Planning p={p} act={act} acceptance />
                        )}
                        {page === "brief" && <Draft p={p} act={act} userId={user?.id} />}
                        {page === "history" && <History p={p} act={act} />}
                      </Suspense>
                    </WorkspaceErrorBoundary>
                  </fieldset>
                </>
              ) : (
                !error && <p role="status">Opening project…</p>
              )}
              <footer>
                <span>
                  <AudioLines size={14} /> BriefReady Studio
                </span>
                <span>Team Ghouls</span>
              </footer>
            </main>
          </div>
        </div>
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <Account>
    {(user, controls) => (
      <App user={user} controls={controls} key={user?.id || "personal"} />
    )}
  </Account>,
);
