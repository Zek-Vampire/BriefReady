import { confirmAction } from "./questionDialog";
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, AudioLines, Plus, X } from "lucide-react";
import {
  api,
  Project,
  Row,
  Mutate,
} from "../Anushree/compiler";
import { Assistant, Recommendation, Turn } from "./Assistant";

import { Evidence } from "./Evidence";
import { Sources } from "./Sources";
import { Intelligence } from "./Intelligence";
import { Clarify } from "./Clarify";
import { Registers, type RecordDraft } from "./Registers";
import { Empty, Field, Pick } from "./Controls";
import "./redline/style.css";
import "./redline/motion.css";
import "./redline/production.css";
import { Atmosphere, MotionToggle } from "./redline/primitives";
import { Icon as RedlineIcon } from "./redline/icons";
import { installMotion } from "./redline/motion.js";
import { ProjectLibrary } from "./ProjectLibrary";
import { Account, User, request } from "./Account";
import { ThemeToggle, Wordmark } from "./ui";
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
const Integrations = lazy(() =>
  import("./Integrations").then((m) => ({ default: m.Integrations })),
);
const Workbench = lazy(() =>
  import("./Workbench").then((m) => ({ default: m.Workbench })),
);

const destinations = [
  ["library", "Project library", "grid"],
  ["new", "New project", "plus"],
  ["analysis", "Evidence explorer", "scan"],
  ["sources", "Source library", "folder"],
  ["intelligence", "Intelligence", "spark"],
  ["assistant", "Project assistant", "chat"],
  ["clarify", "Clarification", "branch"],
  ["scope", "Scope decisions", "checkcircle"],
  ["planning", "Deliverables", "layers"],
  ["acceptance", "Acceptance", "shield"],
  ["brief", "Compiled brief", "file"],
  ["history", "Project history", "clock"],
  ["workbench", "Project workbench", "box"],
  ["integrations", "GitHub & Jira", "link"],
] as const;
const groups: { label: string; keys: Page[] }[] = [
  { label: "Workspace", keys: ["library", "new"] },
  { label: "Understand", keys: ["analysis", "sources", "intelligence"] },
  { label: "Decide", keys: ["assistant", "clarify", "scope"] },
  { label: "Deliver", keys: ["planning", "acceptance", "brief", "workbench", "integrations"] },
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
    const saved = JSON.parse(localStorage.getItem("br-library") || "[]");
    return Array.isArray(saved) ? saved.filter((item) => typeof item?.token === "string" && typeof item?.name === "string") : [];
  } catch {
    return [];
  }
}
function route() {
  const path = readPath();
  return path.view === "workspace"
    ? { token: path.token, page: path.page, requirement: path.requirement }
    : { token: "", page: "library" as Page, requirement: "" };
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
    [cachedProject, setProject] = useState<Project | null>(null),
    [projects, setProjects] = useState<Summary[]>(() => (user ? [] : recent()));
  const [libraryState, setLibraryState] = useState<"loading" | "ready" | "error">(user ? "loading" : "ready");
  const [libraryAttempt, retryLibrary] = useState(0);
  useEffect(() => {
    if (!user || path.page !== "library") return;
    let live = true;
    setLibraryState("loading");
    request("/api/v1/account/projects")
      .then((items) => {
        if (!live) return;
        setProjects(items);
        setLibraryState("ready");
      })
      .catch(() => { if (live) setLibraryState("error"); });
    return () => { live = false; };
  }, [user, path.page, libraryAttempt]);
  const [showMenu, menu] = useState(false);
  const [projectAttempt, retryProject] = useState(0);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 950px)").matches);
  const drawer = compact && showMenu;
  const rail = useRef<HTMLElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const query = matchMedia("(max-width: 950px)");
    const resize = () => { setCompact(query.matches); if (!query.matches) menu(false); };
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    rail.current?.toggleAttribute("inert", compact && !drawer);
    workspace.current?.toggleAttribute("inert", drawer);
    if (!drawer) return;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    rail.current?.querySelector<HTMLButtonElement>(".br-rail-close")?.focus();
    function controlDrawer(event: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        menu(false);
      }
      if (event.key !== "Tab") return;
      const controls = [...(rail.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), summary, input:not(:disabled), select:not(:disabled)',
      ) ?? [])].filter((control) => control.getClientRects().length);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", controlDrawer);
    return () => {
      document.removeEventListener("keydown", controlDrawer);
      document.documentElement.style.overflow = previousOverflow;
      workspace.current?.removeAttribute("inert");
      if (menuTrigger.current?.getClientRects().length) menuTrigger.current.focus();
    };
  }, [compact, drawer]);
  const [source, setSource] = useState(""),
    [name, rename] = useState(""),
    [type, choose] = useState(types[0]),
    [ai, useAI] = useState(false);
  const [organization, setOrganization] = useState({ id: "", name: "" });
  const [destination, setDestination] = useState({ id: "", name: "" });
  async function startProject(sample = "", target = p?.organization_id && p.organization_id !== organization.id
    ? { id: p.organization_id, name: "" }
    : organization) {
    if (route().page === "new" && source && !await confirmAction("Replace intake draft?", "Your current request text will be discarded.", "Start new draft")) return;
    setDestination(target);
    setSource(sample);
    rename("");
    choose(types[0]);
    useAI(false);
    go("new");
  }
  const [id, select] = useState(""),
    [operations, setOperations] = useState<string[]>([]),
    [error, fail] = useState(""),
    [notice, notify] = useState(""),
    [pendingTurns, setPendingTurns] = useState<Record<string, string>>({});
  const current = useRef<Project | null>(null),
    work = useRef(new Set<string>());
  const registerDrafts = useRef<Record<string, Record<string, RecordDraft>>>({});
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
      organization_id: project.organization_id ?? undefined,
    };
    if (user) {
      setProjects((old) => [info, ...old.filter((x) => x.token !== project.token)]);
      return;
    }
    const next = [info, ...recent().filter((x) => x.token !== project.token)];
    try { localStorage.setItem("br-library", JSON.stringify(next)); } catch {}
    setProjects(next);
  }, [user]);
  useEffect(() => {
    const fn = () => {
      const next = route();
      setPath(next);
      if (next.token !== current.current?.token) select("");
      menu(false);
      fail("");
      notify("");
    };
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);
  useEffect(() => {
    let live = true;
    if (path.token && !["library", "new"].includes(path.page)) {
      api("/" + path.token)
        .then((x) => {
          const active = current.current;
          if (live && (!active || active.token !== x.token || active.revision <= x.revision)) accept(x);
        })
        .catch((e) => {
          if (!live) return;
          if (current.current?.token === path.token) {
            current.current = null;
            setProject(null);
          }
          fail(e.message);
        });
    }
    return () => {
      live = false;
    };
  }, [path.token, projectAttempt, accept]);
  const page = path.page,
    projectView = !["new", "library"].includes(page),
    p = projectView && cachedProject?.token === path.token ? cachedProject : null,
    token = p?.token || "";
  const busy = operations.includes(projectView ? token : page);
  const pending = pendingTurns[token] ?? null;
  const retainedDrafts = token ? (registerDrafts.current[token] ??= {}) : undefined;
  const nextDecision = p?.queue.find((key) => p.rows.some((row) => row.id === key));
  function acceptActive(result: Project) {
    if (route().token === result.token && (current.current?.token !== result.token || current.current.revision <= result.revision)) accept(result);
  }
  async function run(fn: () => Promise<void>, key = projectView ? token : page) {
    const startedAt = location.hash;
    if (!key || work.current.has(key)) return false;
    work.current.add(key);
    setOperations([...work.current]);
    fail("");
    notify("");
    try {
      await fn();
      return true;
    } catch (e) {
      if (location.hash === startedAt || route().token === key) {
        fail(e instanceof Error ? e.message : "Request failed. Please retry.");
      }
      return false;
    } finally {
      work.current.delete(key);
      setOperations([...work.current]);
    }
  }
  const act: Mutate = (action, key = "", value = "", fields = {}) =>
    run(async () => {
      const project = current.current;
      if (!project || project.token !== token) throw new Error("Open the project again before saving.");
      const result = await api(
        "/" + project.token + "/work/" + action,
        "POST",
        { revision: project.revision, key, value, fields },
      );
      if (action === "restore")
        try { localStorage.removeItem("br-draft-" + (user ? user.id + "-" : "") + project.token); } catch {}
      acceptActive(result);
      if (route().token === token && action !== "draft") notify("Project saved.");
    });
  async function fetchTurn(project: Project, message: string) {
    setPendingTurns((turns) => ({ ...turns, [project.token]: message }));
    try {
      await api("/" + project.token + "/assistant", "POST", { message });
      acceptActive(await api("/" + project.token));
    } finally {
      setPendingTurns((turns) => {
        const next = { ...turns };
        delete next[project.token];
        return next;
      });
    }
  }
  function analyse() {
    const startingHash = location.hash;
    void run(async () => {
      const result: Project = await api("", "POST", {
        name,
        source,
        project_type: type === types[0] ? "" : type,
        use_groq: ai,
        allow_local_fallback: true,
        ...(destination.id ? { organization_id: destination.id } : {}),
      });
      if (location.hash !== startingHash) return;
      accept(result);
      select("");
      go(result.use_groq ? "assistant" : "analysis", result.token);
      if (result.use_groq) void run(() => fetchTurn(result, ""), result.token);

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
      acceptActive(result);
      if (route().token === token) {
        select(result.queue[0] || "");
        notify("Decision approved.");
      }
    });
  }
  async function proposal(rec: Recommendation) {
    const row = p?.rows.find((r) => r.id === rec.topic);
    if (
      row &&
      (!row.answer || await confirmAction("Replace approved wording?", `Current decision\n${row.answer}\n\nProposed decision\n${rec.proposal}`, "Approve replacement"))
    )
      void approve(row, rec.proposal, row.owner, "AI suggestion");
  }
  const title = destinations.find((d) => d[0] === page)![1];
  const turns: Turn[] =
    p?.transcript.map((t) => ({ message: t.user, ...t.assistant })) || [];
  const review = (key: string) => {
    select(key);
    go("clarify", token);
  };
  return (
    <>
      <a
        className="skip-link"
        tabIndex={drawer ? -1 : 0}
        aria-hidden={drawer || undefined}
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <div className="br-app">
        <div className="app">
          {drawer && (
            <button
              className="scrim"
              aria-hidden="true"
              tabIndex={-1}
              aria-label="Close navigation"
              onClick={() => menu(false)}
            />
          )}
          <aside
            id="br-rail"
            ref={rail}
            role={drawer ? "dialog" : undefined}
            aria-modal={drawer || undefined}
            aria-hidden={compact && !drawer || undefined}
            className={"sidebar" + (drawer ? " open" : "")}
            aria-label="Workspace navigation"
          >
            <div className="sidebar-brand">
              <a href="#/library" aria-label="BriefReady project library">
                <Wordmark />
              </a>
              <button
                className="br-rail-close icon-btn"
                aria-label="Close navigation"
                onClick={() => menu(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="workspace-label">
              <span className="workspace-avatar"><RedlineIcon name={p ? "box" : "grid"} /></span>
              <div><b>{p?.name || "Project library"}</b>
                <small>{p ? (p.use_groq ? "AI-assisted analysis" : "Local analysis") : "BriefReady workspace"}</small>
              </div>
            </div>
            <nav className="sidebar-scroll">
              {groups.filter((group) => p || group.label === "Workspace").map((group) => (
                <div className="nav-group" key={group.label}>
                  <span>{group.label}</span>
                  {group.keys.map((key) => {
                    const item = destinations.find((d) => d[0] === key)!;

                    return (
                      <button
                        key={key}
                        className={"nav-item" + (key === page ? " active" : "")}
                        aria-current={key === page ? "page" : undefined}
                        onClick={() => {
                          menu(false);
                          if (key === "new") { if (page !== "new") startProject(); }
                          else go(key, key === "library" ? "" : token);
                        }}
                      >
                        <RedlineIcon name={item[2]} size={15} />
                        {item[1]}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="sidebar-footer">
              <MotionToggle />
              {controls || <span className="br-personal">Personal workspace</span>}
            </div>
          </aside>
          <div className="app-body" ref={workspace}>
            <header className="topbar">
              <button
                ref={menuTrigger}
                className="mobile-menu icon-btn"
                aria-label="Open navigation"
                aria-expanded={showMenu}
                aria-controls="br-rail"
                onClick={() => menu(true)}
              >
                <RedlineIcon name="menu" />
              </button>
              <div className="breadcrumbs">
                <span>BriefReady</span>
                <RedlineIcon name="chevron" size={13} />
                <strong>{p?.name || title}</strong>
                {p && (
                  <>
                    <RedlineIcon name="chevron" size={13} />
                    <span>{title}</span>
                  </>
                )}
              </div>
              <div className="top-actions">
                <MotionToggle />
                <ThemeToggle />
                <span className="br-ai-state">
                  {p ? (p.use_groq ? "AI mode" : "Local analysis") : organization.name}
                </span>
                <button
                  className="btn primary"
                  disabled={page === "new" || user?.id === "briefready-public-demo-v1"}
                  onClick={() => startProject()}
                >
                  <Plus size={15} /> <span className="br-new-label">New project</span>
                </button>
              </div>
            </header>
            <main id="main-content" className="workspace-main" data-rl-route={path.token + "/" + page} tabIndex={-1}>
              <Atmosphere />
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
                      projectState={libraryState}
                      retryProjects={() => retryLibrary((value) => value + 1)}
                      selectedOrganization={organization.id}
                      onOrganization={setOrganization}
                      signedIn={!!user}
                      userId={user?.id ?? null}
                      samples={examples}
                      open={(id) => go("analysis", id)}
                      join={(id) => go("workbench", id)}
                      start={startProject}
                    />
                  ) : (
                    <div className="intake-desk">
                      <div className="page-heading">
                        <div>
                          <div className="eyebrow"><i /> WORKSPACE / INTAKE</div>
                          <h1>What are we building?</h1>
                          <p className="sub">
                            {destination.name ? `Destination: ${destination.name}`
                              : destination.id ? "Destination: the open project’s organization"
                                : user ? "Destination: your personal workspace" : "Add the original client request to begin analysis."}
                          </p>
                        </div>
                      </div>
                      <div className="split intake-grid">
                        <section className="panel">
                          <Field label="Client request (required)">
                            <textarea
                              className="intake-text"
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
                          <div className="suggestions">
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
                            className="btn primary"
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
                        <aside className="intake-side">
                          <div className="paper-note">
                            <span className="mono">FROM REQUEST TO BRIEF</span>
                            <h2>Start with the client’s words.</h2>
                            <p>Capture the original request, review the evidence, then approve the decisions that enter scope.</p>
                          </div>
                        </aside>
                      </div>
                    </div>
                  )}
                </>
              ) : p ? (
                <>
                  <section className="page-heading" key={page}>
                    <div>
                      <span className="eyebrow">
                        {p.project_type || "Project"} /{" "}
                        {p.use_groq ? "Groq assisted" : "Local analysis"}
                      </span>
                      <h1>{title}</h1>
                      <p>{p.name}</p>
                    </div>
                    {(page === "analysis" || page === "clarify") && <div className="br-page-head-side">
                      <div className="progress-label"><span>Decisions approved</span><b>{p.readiness}%</b></div>
                      <div className="meter" role="progressbar" aria-label="Decisions approved" aria-valuenow={p.readiness} aria-valuemin={0} aria-valuemax={100}>
                        <i style={{ width: p.readiness + "%" }} />
                      </div>
                    </div>}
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
                            <Evidence key={path.requirement} p={p} act={act} onReview={review} initialRequirement={path.requirement} />
                            <button
                              className="btn primary"
                              style={{ marginTop: 14 }}
                              onClick={() => nextDecision ? review(nextDecision) : go("brief", token)}
                            >
                              {nextDecision ? "Review decisions" : "Open brief"}
                            </button>
                          </>
                        )}
                        {page === "integrations" && <Integrations key={token} p={p} />}
                        {page === "workbench" && (
                          <Workbench
                            p={p}
                            onChanged={() => {
                              void api("/" + token).then(acceptActive).catch((error) => fail(error.message));
                            }}
                          />
                        )}
                        {page === "sources" && <Sources token={token} project={p} />}
                        {page === "intelligence" && (
                          <Intelligence
                            p={p}
                            openEvidence={(id) => go("analysis?requirement=" + encodeURIComponent(id), token)}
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
                              <section className="panel">
                                <h2>Review suggestions from local analysis</h2>
                                <p>Open the evidence and clarify suggested requirements using this project's original request.</p>
                                <button onClick={() => go("analysis", token)}>Review evidence</button>
                              </section>
                            )}
                            <button onClick={() => nextDecision ? review(nextDecision) : go("brief", token)}>
                              {nextDecision ? "Review decisions" : "Open brief"}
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
                            openSources={() => go("sources", token)}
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
                              retainedDrafts={retainedDrafts}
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
                          <Planning p={p} act={act} acceptance={false} retainedDrafts={retainedDrafts} />
                        )}
                        {page === "acceptance" && (
                          <Planning p={p} act={act} acceptance retainedDrafts={retainedDrafts} />
                        )}
                        {page === "brief" && <Draft p={p} act={act} userId={user?.id} />}
                        {page === "history" && <History p={p} act={act} />}
                      </Suspense>
                    </WorkspaceErrorBoundary>
                  </fieldset>
                </>
              ) : (
                !path.token ? <Empty>
                  <p>Open a project to use {title.toLowerCase()}.</p>
                  <a href="#/library">Project library</a>
                </Empty> : error ? <button onClick={() => { fail(""); retryProject(projectAttempt + 1); }}>Retry opening project</button>
                  : <p role="status">Opening project…</p>
              )}
            </main>
            <footer className="workspace-footer">
              <span><AudioLines size={14} /> BriefReady Studio</span>
            </footer>
          </div>
        </div>
      </div>
    </>
  );
}
const stopMotion = installMotion();
if ((import.meta as ImportMeta & { hot?: { dispose: (callback: () => void) => void } }).hot) {
  (import.meta as ImportMeta & { hot: { dispose: (callback: () => void) => void } }).hot.dispose(stopMotion);
}
createRoot(document.getElementById("root")!).render(
  <Account>
    {(user, controls) => (
      <App user={user} controls={controls} key={user?.id || "personal"} />
    )}
  </Account>,
);
