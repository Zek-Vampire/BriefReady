import React from "react";
import { Atmosphere, Brand, MotionToggle, Trail } from "./redline/primitives";
import { Icon } from "./redline/icons";
import { motionScroll } from "./redline/motion.js";
import { useTheme } from "./ui";

export function Landing({signedIn: user}: {signedIn: boolean}){const [theme, toggle] = useTheme();
  React.useEffect(() => {
    if (location.hash === "#sample") {
      const sample = document.getElementById("sample");
      sample?.focus({ preventScroll: true });
      sample?.scrollIntoView({ behavior: motionScroll() });
    }
  }, []);
   return <div className="landing">
  <header className="public-nav">
  <a href="#/" aria-label="BriefReady home" onClick={() => window.scrollTo({ top: 0, behavior: motionScroll() })}>
  <Brand/>
  </a>
  <nav>
  <a href="#workflow" onClick={e=>{e.preventDefault();document.getElementById('workflow')?.scrollIntoView({behavior:motionScroll()})}}>Workflow</a>
  <a href="#features" onClick={e=>{e.preventDefault();document.getElementById('features')?.scrollIntoView({behavior:motionScroll()})}}>Features</a>
  <a href="#security" onClick={e=>{e.preventDefault();document.getElementById('security')?.scrollIntoView({behavior:motionScroll()})}}>Trust</a>
  </nav>
  <div className="nav-actions">
  <MotionToggle/>
  <button className="icon-btn" aria-label="Toggle theme" onClick={toggle}>
  <Icon name={theme==='light'?'moon':'sun'}/>
  </button>
  <a className="plain-link" href={user?'#/library':'#/login'}>{user?'Workspace':'Sign in'}</a>
  <a className="btn primary" href={user?'#/library':'#/login?demo=1'}>{user ? "Open workspace" : "Try the demo"} <Icon name="diagonal"/>
  </a>
  </div>
  </header>
  <main>
  <section className="hero">
  <div className="hero-copy">
  <div className="eyebrow">
  <i/> THE REQUIREMENTS WORKSPACE</div>
  <h1>Less ambiguity.<br/>
  <em>More clarity.</em>
  </h1>
  <p>Turn scattered client requests into evidence-backed decisions, actionable requirements and a brief your team can actually build.</p>
  <div className="hero-actions">
  <a className="btn primary large" href={user?'#/library':'#/login?demo=1'}>Explore the workspace <Icon name="arrow"/>
  </a>
  <a className="btn secondary large" href={user?'#/new':'#/register'}>Start a project</a>
  </div>
  <div className="hero-caption">
  <span className="tiny-square"/>From the first conversation to the final handoff.</div>
  </div>
  <div className="hero-art" id="sample" tabIndex={-1}>
  <Atmosphere kind="hero"/>
  <div className="art-grid"/>
  <div className="art-index mono">BR / 01<br/>REQUEST → DELIVERY</div>
  <div className="art-ring ring-one"/>
  <div className="art-ring ring-two"/>
  <Trail/>
  <div className="art-caption mono">TRACEABLE BY DESIGN <span>✳</span>
  </div>
  </div>
  </section>
  <div className="statement">
  <span className="mono">01 / PRINCIPLE</span>
  <strong>Good software starts with <em>good decisions.</em>
  </strong>
  <Icon name="diagonal" size={30}/>
  </div>
  <section id="workflow" className="public-section">
  <div className="section-intro">
  <div className="eyebrow">
  <i/> THE METHOD</div>
  <h2>One continuous<br/>line of reasoning.</h2>
  <p>Keep the evidence, the decision and the work connected. No handoff lost in a chat thread.</p>
  </div>
  <div className="steps">{[['01','Capture','Collect requirements from requests and supporting documents.','file'],['02','Resolve','Find ambiguities and conflicts, then agree on the actual decision.','branch'],['03','Deliver','Compile reviewed requirements into specifications and acceptance criteria.','box']].map(([n,t,c,i])=>
  <article key={n}>
  <span className="mono">/{n}</span>
  <Icon name={i} size={36}/>
  <h3>{t}.</h3>
  <p>{c}</p>
  </article>)}</div>
  </section>
  <section id="features" className="public-section feature-section">
  <div className="section-intro">
  <div className="eyebrow">
  <i/> THE WORKSPACE</div>
  <h2>Built around<br/>the hard part.</h2>
  <p>Not another generic dashboard. A workspace for the work behind the work.</p>
  </div>
  <div className="feature-grid">
  <article className="feature wide">
  <span className="eyebrow">01 / INTELLIGENCE</span>
  <h3>When sources disagree,<br/>make it visible.</h3>
  <div className="comparison">
  <div>
  <small>CLIENT REQUEST</small>
  <p>Refund within 30 days.</p>
  </div>
  <span className="conflict">
  <Icon name="alert"/> Conflict</span>
  <div>
  <small>POLICY</small>
  <p>Refund within 14 days.</p>
  </div>
  </div>
  <p>Review competing statements before they turn into expensive rework.</p>
  </article>
  <article className="feature">
  <Icon name="chat" size={34}/>
  <h3>Make the next question count.</h3>
  <p>Discuss constraints, alternatives and decisions in project context.</p>
  <div className="mini-line">
  <Icon name="branch"/> Review before approving</div>
  </article>
  <article className="feature">
  <Icon name="file" size={34}/>
  <h3>Ready to hand off.</h3>
  <p>Collect decisions, criteria and open questions into a structured brief.</p>
  <div className="mini-line">
  <Icon name="checkcircle"/> Traceable requirements</div>
  </article>
  <article className="feature wide ink">
  <span className="eyebrow">04 / DELIVERY</span>
  <h3>From a sentence<br/>to something buildable.</h3>
  <div className="delivery-track">
  <span>
  <Icon name="file"/> Request</span>
  <Icon name="arrow"/>
  <span>
  <Icon name="checkcircle"/> Decision</span>
  <Icon name="arrow"/>
  <span>
  <Icon name="box"/> Work</span>
  </div>
  </article>
  </div>
  </section>
  <section id="security" className="public-section trust">
  <Icon name="shield" size={40}/>
  <div>
  <h2>Keep the human in control.</h2>
  <p>Evidence stays visible. Decisions are reviewed before handoff. Manage access with workspace roles and review changes before sending work to a connected provider.</p>
  </div>
  </section>
  <section className="final-cta">
  <Atmosphere kind="red"/>
  <div>
  <div className="eyebrow">START WITH CLARITY</div>
  <h2>Make the next<br/>brief your best.</h2>
  </div>
  <a className="btn inverted large" href={user?'#/library':'#/login?demo=1'}>{user ? "Open workspace" : "Open the demo"} <Icon name="arrow"/>
  </a>
  </section>
  </main>
  <footer className="public-footer">
  <Brand/>
  <span>Requirements. Decisions. Delivery.</span>
  <a href="https://github.com/Zek-Vampire/BriefReady#readme">Documentation</a>
  </footer>
  </div>}
