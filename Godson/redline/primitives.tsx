import React from "react";
import { Icon } from "./icons";
import { motionEnabled, setMotionEnabled } from "./motion.js";

export class MotionToggle extends React.Component{state={enabled:motionEnabled(),reduced:window.matchMedia('(prefers-reduced-motion: reduce)').matches}; sync=()=>this.setState({enabled:document.documentElement.dataset.motion==='on',reduced:window.matchMedia('(prefers-reduced-motion: reduce)').matches});componentDidMount(){window.addEventListener('redline-motion-change',this.sync);this.sync()}componentWillUnmount(){window.removeEventListener('redline-motion-change',this.sync)}render(){return <button type="button" className="motion-setting" aria-label="Decorative motion" aria-pressed={this.state.enabled} disabled={this.state.reduced} title={this.state.reduced?'Reduced motion is enabled in your system settings':'Turn decorative motion and cursor effects on or off'} onClick={()=>setMotionEnabled(!this.state.enabled)}>
  <i aria-hidden="true"/> Motion {this.state.enabled?'on':'off'}</button>}}
export function Atmosphere({kind='paper'}){return <div className={'rl-atmosphere rl-'+kind} aria-hidden="true">
  <i className="rl-light rl-light-a"/>
  <i className="rl-light rl-light-b"/>
  <i className="rl-grid-light"/>
  </div>}
export function Brand(){return <span className="brand">
  <span className="brand-mark">
  <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">
  <path fill="currentColor" d="M7 6h11c7 0 10 9 3 12l5 8h-7l-5-8h-1v8H7V6zm6 5v3h5c3 0 3-3 0-3zM25 4h5v5h-5z"/>
  </svg>
  </span>BriefReady<span className="brand-dot">.</span>
  </span>}
function Pill({children,tone=''}: {children: React.ReactNode; tone?: string}){return <span className={'pill '+tone}>
  <span className="status-dot"/>{children}</span>}
export function Trail(){return <div className="trail">
  <div className="trail-top">
  <span className="mono">WORKFLOW / 001</span>
  <Pill tone="green">Illustrative</Pill>
  </div>
  <div className="trail-row">
  <div className="trail-icon">
  <Icon name="file"/>
  </div>
  <div>
  <small>SOURCE / 01</small>
  <b>Client request</b>
  <p>“Guests should be able to pay without an account.”</p>
  </div>
  </div>
  <div className="trail-line"/>
  <div className="trail-decision">
  <span className="mono">DECISION / R-01</span>
  <div>
  <Icon name="checkcircle" size={24}/>
  <b>Guest checkout</b>
  </div>
  <p>Allow guests to complete payment without registration.</p>
  <Pill tone="green">Approved</Pill>
  </div>
  <div className="trail-line"/>
  <div className="trail-row">
  <div className="trail-icon">
  <Icon name="box"/>
  </div>
  <div>
  <small>DELIVERY / 01</small>
  <b>Checkout acceptance test</b>
  <p>Linked to approved requirement</p>
  </div>
  </div>
  <div className="trail-bottom">
  <Icon name="link" size={15}/> Every decision has a source.</div>
  </div>}
