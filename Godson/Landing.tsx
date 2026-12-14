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
import { loginHref } from "./routes";
import {
  Motif,
  Reveal,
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
    <button type="button" className="br-nav-link" onClick={() => jump(id)}>
      {children}
    </button>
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
        <svg className="br-preview-wire" viewBox="0 0 420 330" fill="none" aria-hidden="true">
          <path d="M28 54h96c26 0 30 44 54 44h22M28 152h60c24 0 30 22 50 22h40M28 254h96c26 0 30-38 54-38h22" stroke="currentColor" strokeWidth="1" opacity=".38" />
          <path d="M200 98h52M200 174h78M200 216h52" stroke="currentColor" strokeWidth="1" opacity=".5" />
          <path d="M252 174h58c22 0 22-38 44-38h38" stroke="currentColor" strokeWidth="1" opacity=".55" />
          <circle cx="200" cy="98" r="3.2" className="br-preview-node" />
          <circle cx="278" cy="174" r="3.2" className="br-preview-node" />
          <circle cx="352" cy="136" r="4" className="br-preview-node is-hot" />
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
      <Reveal>
        <SectionHead
          eyebrow="How it works"
          id="how-title"
          title="One path from scattered notes to approved delivery."
          copy="The workspace keeps the order of work visible: evidence first, a human decision second, delivery last."
        />
      </Reveal>
      <ol className="br-steps">
        <svg className="br-beam" viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
          <path d="M40 20h920" />
          <circle cx="40" cy="20" r="4" />
          <circle cx="540" cy="20" r="4" />
          <circle cx="960" cy="20" r="4" />
        </svg>
        {steps.map((step, index) => (
          <Reveal key={step.n} delay={index * 70} className="br-step-wrap">
            <li className="br-step">
              <span className="br-step-num">{step.n}</span>
              <span className="br-step-icon" aria-hidden="true">
                <step.icon size={19} />
              </span>
              <h3>{step.title}</h3>
              <p>{step.copy}</p>
            </li>
          </Reveal>
        ))}
      </ol>
    </section>
  );
}

function Bento() {
  return (
    <section className="br-section" id="features" aria-labelledby="features-title">
      <Reveal>
        <SectionHead
          eyebrow="Capabilities"
          id="features-title"
          title="Built for the hard part: agreeing on what is true."
          copy="Explore evidence, review decisions and deliver approved work in one workspace."
        />
      </Reveal>
      <div className="br-bento">
        <Reveal className="br-bento-wide">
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
            <Note>Evaluation pending: the 200+ independently labelled pairs are not complete.</Note>
          </article>
        </Reveal>
        <Reveal delay={60}>
          <article className="br-tile">
            <div className="br-tile-head">
              <span className="br-tile-icon">
                <ShieldCheck size={18} />
              </span>
            </div>
            <h3>Isolation you can inspect</h3>
            <p>
              Organizations, project roles, same-origin writes and session revocation sit on the
              server. Audit history records who changed what.
            </p>
            <ul className="br-facts">
              <li>
                <Check size={14} /> Owner, Admin, Member roles
              </li>
              <li>
                <Check size={14} /> CSRF-protected writes
              </li>
              <li>
                <Check size={14} /> Checksummed workspace backup
              </li>
            </ul>
          </article>
        </Reveal>
        <Reveal delay={100}>
          <article className="br-tile br-tile-delivery">
            <div className="br-tile-head">
              <span className="br-tile-icon">
                <GitBranch size={18} />
              </span>
              <span className="br-pill br-pill-warn">Jira webhooks closed</span>
            </div>
            <h3>Delivery that keeps its receipt</h3>
            <p>
              Publish an approved requirement, preview the exact payload, then confirm with your
              password. A second click cannot open a second issue.
            </p>
            <div className="br-issue-row">
              <span className="br-issue-key">#142</span>
              <span>Guest checkout and receipt link</span>
              <span className="br-issue-state">Open</span>
            </div>
            <Note>
              Jira webhook receipt stays at 503 until its 3LO authentication is verified. Manual
              and scheduled reads continue.
            </Note>
          </article>
        </Reveal>
        <Reveal delay={40}>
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
        </Reveal>
        <Reveal delay={80}>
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
        </Reveal>
        <Reveal delay={120}>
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
        </Reveal>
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
      <Reveal>
        <SectionHead
          eyebrow="Product tour"
          id="tour-title"
          title="Look inside before you sign in."
          copy="Three views from the same example project. Use the arrow keys to move between them."
        />
      </Reveal>
      <Reveal delay={80}>
        <Tabs label="Product tour" items={tour} />
      </Reveal>
    </section>
  );
}

function Trust() {
  return (
    <section className="br-section br-trust" id="security" aria-labelledby="security-title">
      <div className="br-trust-grid">
        <Reveal>
          <SectionHead
            eyebrow="Trust and limits"
            id="security-title"
            title="Honest boundaries are part of the design."
            copy="BriefReady does not claim certification, perfect accuracy or hosted restore. It shows what the server actually did."
          />
          <ul className="br-trust-list">
            <li>
              <Lock size={17} />
              <div>
                <strong>Organization scope on every request</strong>
                <p>Membership and role checks run on the server, not in the interface.</p>
              </div>
            </li>
            <li>
              <ShieldCheck size={17} />
              <div>
                <strong>Approval cannot be overwritten by a chat reply</strong>
                <p>An agreed requirement changes only through its review path.</p>
              </div>
            </li>
            <li>
              <RefreshCw size={17} />
              <div>
                <strong>Backup now, restore locally</strong>
                <p>
                  Owners can export a verified workspace archive. Restore is a local operator step,
                  not hosted self-service.
                </p>
              </div>
            </li>
            <li>
              <ScanLine size={17} />
              <div>
                <strong>Every evidence link is inspectable</strong>
                <p>Quotes keep their source version and character range.</p>
              </div>
            </li>
          </ul>
        </Reveal>
        <Reveal delay={100}>
          <aside className="br-status-card">
            <span className="br-eyebrow">
              <i aria-hidden="true" />
              Current gates
            </span>
            <h3>What is live, what is local</h3>
            <ul>
              <li>
                <span>Core workspace</span>
                <span className="br-pill br-pill-ok">Working locally</span>
              </li>
              <li>
                <span>GitHub delivery</span>
                <span className="br-pill br-pill-ok">Fixture tested</span>
              </li>
              <li>
                <span>Jira delivery</span>
                <span className="br-pill br-pill-warn">Auth unverified</span>
              </li>
              <li>
                <span>Semantic evaluation</span>
                <span className="br-pill br-pill-warn">Pending</span>
              </li>
              <li>
                <span>Hosted restore</span>
                <span className="br-pill br-pill-quiet">Not offered</span>
              </li>
            </ul>
            <p className="br-status-note">
              <CircleAlert size={14} />
              Live acceptance needs an operator authorisation and a named test environment.
            </p>
          </aside>
        </Reveal>
      </div>
    </section>
  );
}

export function Landing({ signedIn }: { signedIn: boolean }) {
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu]);
  const start = signedIn ? "#/library" : loginHref("library", true);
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
        <a className="br-nav-brand" href={signedIn ? "#/library" : "#top"} aria-label="BriefReady home">
          <Wordmark />
        </a>
        <nav className="br-nav-links" aria-label="Public sections">
          <SectionLink id="how">How it works</SectionLink>
          <SectionLink id="features">Features</SectionLink>
          <SectionLink id="security">Security</SectionLink>
          <a className="br-nav-link" href="#/login">Sign in</a>
        </nav>
        <div className="br-nav-actions">
          <ThemeToggle />
          <a className="br-btn br-btn-primary br-btn-sm" href={start}>
            {signedIn ? "Open workspace" : "Explore the demo"} <ArrowRight size={15} />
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
            <a href="#/login" onClick={() => setMenu(false)}>Sign in</a>
            <a className="br-btn br-btn-primary" href={start} onClick={() => setMenu(false)}>
              {signedIn ? "Open workspace" : "Explore the demo"}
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
              From ambiguity to a <span className="br-gradient">build-ready</span> brief.
            </h1>
            <p className="br-hero-lead">
              Turn scattered requests and source documents into reviewed requirements, technical
              specifications and delivery work.
            </p>
            <div className="br-actions">
              <a className="br-btn br-btn-primary" href={start}>
                Explore the demo <ArrowRight size={17} />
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

        <Reveal>
          <Workflow />
        </Reveal>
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
              Open the prepared commerce example, review a decision and compile the brief. The
              workspace is separate from the team’s real projects.
            </p>
            <div className="br-actions">
              <a className="br-btn br-btn-light" href={start}>
                Explore the demo <ArrowRight size={17} />
              </a>
              <a className="br-btn br-btn-ghost-light" href={signedIn ? "#/library" : "#/register"}>
                {signedIn ? "Open your library" : "Create an account"}
              </a>
            </div>
            <p className="br-final-note">
              Judge access uses the prepared credentials supplied with the submission.
            </p>
          </div>
        </section>
      </main>

      <footer className="br-footer">
        <div className="br-footer-brand">
          <Wordmark />
          <p>
            A requirements workspace with a visible evidence trail. Built by Team Ghouls for
            CodeAstra Round 3.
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
          <a href="#/login">Sign in</a>
          <a href="#/register">Create account</a>
          {signedIn && <a href="#/library">Project library</a>}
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
