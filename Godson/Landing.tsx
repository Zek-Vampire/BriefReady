import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  FileJson,
  FileText,
  GitBranch,
  Layers3,
  Lock,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Waypoints,
} from "lucide-react";
import {
  Motif,
  SectionHead,
  Tabs,
  ThemeToggle,
  Wordmark,
} from "./ui";
import "./landing.css";

const REPO = "https://github.com/Zek-Vampire/BriefReady";

function jump(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
  section.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
}

function SectionLink({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <a className="br-nav-link" href={"#" + id} onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
      jump(id);
    }}>{children}</a>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="br-illustrative">
      <i aria-hidden="true" />
      {children}
    </p>
  );
}

function Preview() {
  return (
    <figure className="br-preview">
      <div className="br-preview-chrome">
        <Layers3 size={16} aria-hidden="true" />
        <strong>Commerce platform</strong>
        <span className="br-pill br-pill-soft">Example workspace</span>
      </div>
      <div className="br-preview-body">
        <svg className="br-preview-wire" viewBox="0 0 21 100" preserveAspectRatio="none" fill="none" aria-hidden="true">
          <path d="M10 0v100" stroke="currentColor" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="br-preview-card br-preview-brief">
          <span className="br-preview-label">
            <FileText size={13} /> Client brief
          </span>
          <p>“We need a commerce platform with guest checkout, refunds and delivery tracking.”</p>
        </div>
        <div className="br-preview-card br-preview-evidence">
          <span className="br-preview-label">
            <ScanLine size={13} /> Evidence · request, characters 41–96
          </span>
          <p>
            “Guests should be able to <mark>pay without creating an account</mark>.”
          </p>
        </div>
        <div className="br-preview-card br-preview-decision">
          <div className="br-preview-decision-head">
            <span className="br-preview-label">
              <Waypoints size={13} /> Decision
            </span>
            <span className="br-pill br-pill-ok">
              <Check size={12} /> Confirmed
            </span>
          </div>
          <strong>Guest checkout</strong>
          <p>Shoppers can pay without an account. Order lookup uses a signed receipt link.</p>
          <div className="br-preview-meta">
            <span>Owner · Commerce lead</span>
            <span>Criteria · 2</span>
          </div>
        </div>
        <div className="br-preview-card br-preview-delivery">
          <span className="br-preview-label">
            <GitBranch size={13} /> Delivery
          </span>
          <div className="br-preview-issue">
            <span className="br-preview-issue-dot" aria-hidden="true" />
            <div>
              <strong>Guest checkout and receipt link</strong>
              <small>GitHub · illustrative issue · linked after approval</small>
            </div>
            <span className="br-pill br-pill-soft">Open</span>
          </div>
        </div>
      </div>
      <figcaption>
        Illustrative workflow. Example wording and delivery states show how the product works.
      </figcaption>
    </figure>
  );
}

const steps = [
  {
    n: "01",
    title: "Import the request",
    copy: "Add the client’s own words and supporting documents. BriefReady keeps the exact quotation behind every requirement.",
    icon: FileText,
  },
  {
    n: "02",
    title: "Resolve decisions",
    copy: "Compare evidence, answer open questions and approve the wording. A suggestion never becomes an approved decision on its own.",
    icon: Waypoints,
  },
  {
    n: "03",
    title: "Generate and hand off",
    copy: "Compile the brief, technical artefacts and acceptance checks. Send approved work to GitHub or Jira with a recorded trace.",
    icon: Layers3,
  },
];

function Workflow() {
  return (
    <section className="br-section br-workflow" id="how" aria-labelledby="how-title">
      <div>
        <SectionHead
          eyebrow="How it works"
          id="how-title"
          title="One path from scattered notes to approved delivery."
          copy="The workspace keeps the order of work visible: evidence first, a human decision second, delivery last."
        />
      </div>
      <ol className="br-steps">
        <svg className="br-beam" viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
          <path d="M40 20h920" />
          <circle cx="40" cy="20" r="4" />
          <circle cx="540" cy="20" r="4" />
          <circle cx="960" cy="20" r="4" />
        </svg>
        {steps.map((step) => (
          <div key={step.n} className="br-step-wrap">
            <li className="br-step">
              <span className="br-step-num">{step.n}</span>
              <span className="br-step-icon" aria-hidden="true">
                <step.icon size={19} />
              </span>
              <h3>{step.title}</h3>
              <p>{step.copy}</p>
            </li>
          </div>
        ))}
      </ol>
    </section>
  );
}

function Bento() {
  return (
    <section className="br-section" id="features" aria-labelledby="features-title">
      <div>
        <SectionHead
          eyebrow="Capabilities"
          id="features-title"
          title="Built for the hard part: agreeing on what is true."
          copy="Explore evidence, review decisions and deliver approved work in one workspace."
        />
      </div>
      <div className="br-bento">
        <div className="br-bento-wide">
          <article className="br-tile br-tile-semantic">
            <div className="br-tile-head">
              <span className="br-tile-icon">
                <Sparkles size={18} />
              </span>
              <span className="br-pill br-pill-soft">Semantic intelligence</span>
            </div>
            <h3>Two documents can disagree. BriefReady shows you where.</h3>
            <p>
              The engine compares statements across sources and labels each pair: equivalent,
              contradictory, related but distinct, unrelated or uncertain. You review every
              finding; no merge happens automatically.
            </p>
            <div className="br-compare" role="img" aria-label="Example comparison: 'Guests may check out' and 'An account is required' labelled Contradictory">
              <div className="br-compare-side">
                <small>Request · v1</small>
                <p>“Guests may check out without an account.”</p>
              </div>
              <span className="br-compare-tag">Contradictory</span>
              <div className="br-compare-side is-quiet">
                <small>Policy note · v2</small>
                <p>“An account is required before payment.”</p>
              </div>
            </div>
            <Note>Review suggested comparisons before changing project requirements.</Note>
          </article>
        </div>
        <div>
          <article className="br-tile">
            <div className="br-tile-head">
              <span className="br-tile-icon">
                <ShieldCheck size={18} />
              </span>
            </div>
            <h3>Control access to projects</h3>
            <p>
              Choose who can view or change a project and see changes in its audit history.
            </p>
            <ul className="br-facts">
              <li>
                <Check size={14} /> Owner, Admin, Member roles
              </li>
              <li>
                <Check size={14} /> Session controls
              </li>
              <li>
                <Check size={14} /> Checksummed workspace backup
              </li>
            </ul>
          </article>
        </div>
        <div>
          <article className="br-tile br-tile-delivery">
            <div className="br-tile-head">
              <span className="br-tile-icon">
                <GitBranch size={18} />
              </span>
            </div>
            <h3>Turn approved scope into tasks</h3>
            <p>
              Preview a task before sending it to a connected issue tracker.
            </p>
            <div className="br-issue-row">
              <span className="br-issue-key">#142</span>
              <span>Guest checkout and receipt link</span>
              <span className="br-issue-state">Open</span>
            </div>
            <Note>
              Review the destination and confirm each delivery before it is sent.
            </Note>
          </article>
        </div>
        <div>
          <article className="br-tile">
            <span className="br-tile-icon">
              <FileText size={18} />
            </span>
            <h3>Sources keep their fingerprints</h3>
            <p>
              PDF, DOCX, XLSX, CSV, TXT and Markdown uploads keep immutable versions, extraction
              status and the character span of every quote.
            </p>
          </article>
        </div>
        <div>
          <article className="br-tile">
            <span className="br-tile-icon">
              <FileJson size={18} />
            </span>
            <h3>Specifications you can hand over</h3>
            <p>
              Requirements, architecture, decisions, OpenAPI and acceptance checks name the
              requirement versions they were built from. Export stays real.
            </p>
          </article>
        </div>
        <div>
          <article className="br-tile">
            <span className="br-tile-icon">
              <RefreshCw size={18} />
            </span>
            <h3>Failure is a designed state</h3>
            <p>
              Empty, stale, duplicate, unavailable and access-denied states each show the next safe
              action. No spinner runs forever.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}

const tour = [
  {
    id: "requirements",
    label: "Requirements",
    content: (
      <div className="br-tour-grid">
        <div className="br-tour-copy">
          <h3>A decision connects to the sentence that caused it.</h3>
          <p>
            Select a requirement to see the exact quotation, its source version and whether the
            wording was extracted or inferred. Unanswered rows stay visibly open.
          </p>
          <ul className="br-facts">
            <li>
              <Check size={14} /> Exact character spans, never paraphrased quotes
            </li>
            <li>
              <Check size={14} /> Proposed and Confirmed are different states
            </li>
            <li>
              <Check size={14} /> A changed approval opens a new review
            </li>
          </ul>
        </div>
        <div className="br-mock">
          <div className="br-mock-bar">
            <span>Evidence explorer</span>
            <span className="br-pill br-pill-warn">3 open</span>
          </div>
          <div className="br-mock-split">
            <ul className="br-mock-list">
              <li className="is-active">Guest checkout</li>
              <li>Refund window</li>
              <li>Delivery tracking</li>
              <li>Payment provider</li>
            </ul>
            <div className="br-mock-detail">
              <small>Guest checkout · Proposed</small>
              <blockquote>
                “Guests should be able to <mark>pay without creating an account</mark>.”
              </blockquote>
              <p>Owner · Commerce lead</p>
              <span className="br-mock-action">Review decision</span>
            </div>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: "intelligence",
    label: "Intelligence",
    content: (
      <div className="br-tour-grid">
        <div className="br-tour-copy">
          <h3>Findings are proposals for a human, not silent edits.</h3>
          <p>
            Run the deterministic pass with no provider, or a semantic pass when a provider is
            configured. Results show the method, the evidence pair and the exact label.
          </p>
          <ul className="br-facts">
            <li>
              <Check size={14} /> Deterministic rules work offline
            </li>
            <li>
              <Check size={14} /> Partial and cancelled runs stay visible
            </li>
            <li>
              <Check size={14} /> Review notes are required to dismiss
            </li>
          </ul>
        </div>
        <div className="br-mock">
          <div className="br-mock-bar">
            <span>Intelligence · 12 findings</span>
            <span className="br-pill br-pill-soft">Stale basis</span>
          </div>
          <article className="br-mock-finding">
            <span className="br-pill br-pill-danger">Contradiction</span>
            <p>Guest checkout conflicts with the payment policy.</p>
            <small>Detected by rule · contradiction.payment-account</small>
            <span className="br-mock-action">Review finding</span>
          </article>
          <article className="br-mock-finding is-quiet">
            <span className="br-pill br-pill-soft">Ambiguity</span>
            <p>“Fast delivery” has no measurable target.</p>
            <small>Suggest a clarification question</small>
          </article>
        </div>
      </div>
    ),
  },
  {
    id: "delivery",
    label: "Delivery",
    content: (
      <div className="br-tour-grid">
        <div className="br-tour-copy">
          <h3>Work leaves the workspace only after approval.</h3>
          <p>
            The outgoing payload is shown before it is sent. The external issue, its state and its
            uncertainty are recorded next to the requirement.
          </p>
          <ul className="br-facts">
            <li>
              <Check size={14} /> Password confirmation before publish
            </li>
            <li>
              <Check size={14} /> Duplicate-create guard on the server
            </li>
            <li>
              <Check size={14} /> Reconcile, not retry, when the result is uncertain
            </li>
          </ul>
        </div>
        <div className="br-mock">
          <div className="br-mock-bar">
            <span>Delivery · GitHub</span>
            <span className="br-pill br-pill-soft">Scheduler off</span>
          </div>
          <div className="br-mock-payload">
            <small>Payload preview</small>
            <pre>{`{
  "title": "Guest checkout",
  "body": "Approved requirement…",
  "labels": ["briefready"]
}`}</pre>
          </div>
          <div className="br-preview-issue">
            <span className="br-preview-issue-dot" aria-hidden="true" />
            <div>
              <strong>Guest checkout and receipt link</strong>
              <small>Linked · last verified 2 minutes ago</small>
            </div>
            <span className="br-pill br-pill-ok">Synced</span>
          </div>
        </div>
      </div>
    ),
  },
];

function Tour() {
  return (
    <section className="br-section br-tour" id="tour" aria-labelledby="tour-title">
      <div>
        <SectionHead
          eyebrow="Product tour"
          id="tour-title"
          title="Explore a sample project."
          copy="Review the evidence, the scope decision and the delivery task in this read-only storefront example."
        />
      </div>
      <div>
        <Tabs label="Product tour" items={tour} />
      </div>
    </section>
  );
}

function Trust() {
  return (
    <section className="br-section br-trust" id="security" aria-label="Security">
      <h2>Keep control of your project</h2>
      <ul className="br-trust-list">
        <li><ScanLine size={17} /><div><strong>Trace each decision</strong><p>Review the original quote and its source version.</p></div></li>
        <li><ShieldCheck size={17} /><div><strong>Approve changes</strong><p>Review suggested wording before it enters scope.</p></div></li>
        <li><Lock size={17} /><div><strong>Manage access</strong><p>Use workspace roles and revoke active sessions.</p></div></li>
        <li><FileJson size={17} /><div><strong>Export a backup</strong><p>Workspace owners can download a verified archive.</p></div></li>
      </ul>
    </section>
  );
}

export function Landing({ signedIn }: { signedIn: boolean }) {
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    function followSection() {
      const fragment = location.hash.slice(1);
      if (["how", "features", "security", "tour", "top"].includes(fragment)) jump(fragment);
    }
    followSection();
    window.addEventListener("hashchange", followSection);
    return () => window.removeEventListener("hashchange", followSection);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu]);
  const start = signedIn ? "#/library" : "#tour";
  const startLabel = signedIn ? "Open workspace" : "Try the demo";
  function openSample(event: React.MouseEvent<HTMLAnchorElement>) {
    if (signedIn || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== "#tour") history.pushState(null, "", "#tour");
    jump("tour");
  }
  return (
    <div className="br-landing">
      <a
        className="br-skip"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="br-nav">
        <a className="br-nav-brand" href="#/" aria-label="BriefReady home" onClick={(event) => {
          if (location.hash === "#/" || !location.hash) event.preventDefault();
          jump("top");
        }}>
          <Wordmark />
        </a>
        <nav className="br-nav-links" aria-label="Public sections">
          <SectionLink id="how">How it works</SectionLink>
          <SectionLink id="features">Features</SectionLink>
          <SectionLink id="security">Security</SectionLink>
          {!signedIn && <a className="br-nav-link" href="#/login">Sign in</a>}
        </nav>
        <div className="br-nav-actions">
          <ThemeToggle />
          <a className="br-btn br-btn-primary br-btn-sm" href={start} onClick={openSample}>
            {startLabel} <ArrowRight size={15} />
          </a>
          <button
            type="button"
            className="br-nav-menu"
            aria-label={menu ? "Close menu" : "Open menu"}
            aria-expanded={menu}
            aria-controls="br-mobile-menu"
            onClick={() => setMenu(!menu)}
          >
            <span aria-hidden="true" />
            <span aria-hidden="true" />
          </button>
        </div>
        {menu && (
          <div className="br-mobile-menu" id="br-mobile-menu">
            <button type="button" onClick={() => { setMenu(false); jump("how"); }}>
              How it works
            </button>
            <button type="button" onClick={() => { setMenu(false); jump("features"); }}>
              Features
            </button>
            <button type="button" onClick={() => { setMenu(false); jump("security"); }}>
              Security
            </button>
            {!signedIn && <a href="#/login" onClick={() => setMenu(false)}>Sign in</a>}
            <a className="br-btn br-btn-primary" href={start} onClick={(event) => { setMenu(false); openSample(event); }}>
              {startLabel}
            </a>
          </div>
        )}
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="br-hero" id="top" aria-labelledby="hero-title">
          <div className="br-hero-copy">
            <span className="br-eyebrow">
              <Motif className="br-eyebrow-motif" />
              Requirements → decisions → delivery
            </span>
            <h1 id="hero-title">
              Turn client requests into a <span className="br-gradient">build-ready brief.</span>
            </h1>
            <p className="br-hero-lead">
              Turn scattered requests and source documents into reviewed requirements, technical
              specifications and delivery work.
            </p>
            <div className="br-actions">
              <a className="br-btn br-btn-primary" href={start} onClick={openSample}>
                {startLabel} <ArrowRight size={17} />
              </a>
              <a className="br-btn br-btn-secondary" href={signedIn ? "#/new" : "#/register"}>
                {signedIn ? "Start a project" : "Create an account"}
              </a>
            </div>
            <p className="br-hero-switch">
              {signedIn ? (
                <>You are signed in. <a href="#/library">Open your library</a>.</>
              ) : (
                <>Already have an account? <a href="#/login">Sign in</a>.</>
              )}
            </p>
            <ul className="br-hero-facts">
              <li>
                <Check size={14} /> Synthetic sample project
              </li>
              <li>
                <Check size={14} /> Human approval before publishing
              </li>
              <li>
                <Check size={14} /> No paid service required
              </li>
            </ul>
          </div>
          <div className="br-hero-visual">
            <div className="br-aurora" aria-hidden="true" />
            <Preview />
          </div>
        </section>

        <div>
          <Workflow />
        </div>
        <Bento />
        <Tour />
        <Trust />

        <section className="br-final" aria-labelledby="final-title">
          <div className="br-final-art" aria-hidden="true" />
          <div className="br-final-inner">
            <span className="br-eyebrow">
              <i aria-hidden="true" />
              Start with a sample
            </span>
            <h2 id="final-title">Try BriefReady with a sample project.</h2>
            <p>
              Explore how a request for guest checkout becomes an agreed requirement and a delivery task.
            </p>
            <div className="br-actions">
              <a className="br-btn br-btn-light" href={start} onClick={openSample}>
                {startLabel} <ArrowRight size={17} />
              </a>
              <a className="br-btn br-btn-ghost-light" href={signedIn ? "#/library" : "#/register"}>
                {signedIn ? "Open your library" : "Create an account"}
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="br-footer">
        <div className="br-footer-brand">
          <Wordmark />
          <p>
            A requirements workspace with a clear evidence trail from the first request to delivery.
          </p>
        </div>
        <nav aria-label="Product">
          <h2>Product</h2>
          <button type="button" onClick={() => jump("how")}>How it works</button>
          <button type="button" onClick={() => jump("features")}>Features</button>
          <button type="button" onClick={() => jump("security")}>Security</button>
        </nav>
        <nav aria-label="Workspace">
          <h2>Workspace</h2>
          {signedIn ? <a href="#/library">Project library</a> : <>
            <a href="#/login">Sign in</a>
            <a href="#/register">Create account</a>
          </>}
        </nav>
        <nav aria-label="Project">
          <h2>Project</h2>
          <a href={REPO} target="_blank" rel="noreferrer noopener">
            Source repository <ArrowUpRight size={13} />
          </a>
          <a href={REPO + "#readme"} target="_blank" rel="noreferrer noopener">
            Documentation <ArrowUpRight size={13} />
          </a>
        </nav>
      </footer>
    </div>
  );
}
