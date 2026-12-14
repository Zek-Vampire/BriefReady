/* Redline Choreography — original, zero-dependency progressive enhancement.
 * WAAPI entrances, delegated pointer lighting, visible-only ambient loops.
 * No state changes, no event interception, no route delays. */
const key='redline-motion';
let fallback='on';
const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)');
export function motionEnabled(){try{return !reduced().matches&&localStorage.getItem(key)!=='off'}catch{return !reduced().matches&&fallback!=='off'}}
export const motionScroll=()=>motionEnabled()?'smooth':'auto';
export function setMotionEnabled(enabled){fallback=enabled?'on':'off';try{localStorage.setItem(key,fallback)}catch{}document.documentElement.dataset.motion=motionEnabled()?'on':'off';window.dispatchEvent(new Event('redline-motion-change'))}
const cards='.project-card,.feature,.metric,.record-card,.demo-box,.upload-zone,.decision-block,.trail,.panel,.list-panel,.detail-panel,.chat-panel,.integration-grid>article';
const scenes='.hero-art,.auth-art,.workspace-hero,.final-cta,.workspace-main,.rl-atmosphere,.trail,.project-card,.feature,.metric,.record-card,.panel,.list-panel,.detail-panel,.chat-panel,.demo-box,.upload-zone,.decision-block';
const revealTargets='.landing .section-intro,.landing .steps>article,.landing .feature,.landing .statement,.landing .trust,.landing .final-cta';
export function installMotion(){
 const html=document.documentElement, root=document.getElementById('root'), reduce=reduced(), fine=window.matchMedia('(hover:hover) and (pointer:fine)'), forced=window.matchMedia('(forced-colors:active)');
 let enabled=motionEnabled()&&!forced.matches, current=null, pending=null, frame=0, observerFrame=0, lastRoute='', lastSurface=null;
 const seen=new WeakSet(), observed=new Set(), active=new Map();
 function stop(el){const a=active.get(el);if(a){a.cancel();active.delete(el)}}
 function clearMotion(){for(const a of active.values())a.cancel();active.clear()}
 function clearLight(){current?.classList.remove('rl-lit');current=null;pending=null;if(frame)cancelAnimationFrame(frame);frame=0}
 function sync(){enabled=motionEnabled()&&!forced.matches;html.dataset.motion=enabled?'on':'off';html.dataset.pointer=fine.matches?'fine':'coarse';if(!enabled){clearMotion();clearLight()}if(!fine.matches)clearLight()}
 function reveal(el,index=0,mode='rise',repeat=false){
   if(!enabled||!el?.isConnected||(!repeat&&seen.has(el))||!el.animate||document.hidden)return;
   stop(el);seen.add(el);
   const desktop=window.innerWidth>=700, delay=Math.min(index,4)*48;
   const interactive='button,a[href],input,textarea,select,summary,[tabindex]';
   const containsControls=el.matches(interactive)||!!el.querySelector(interactive);
   const distance=mode==='detail'?12:desktop?24:16;
   const frames=containsControls?[{opacity:0},{opacity:1}]:[{opacity:0,transform:`translate3d(0,${distance}px,0)`},{opacity:1,transform:'translate3d(0,0,0)'}];
   // One animation owns transform/opacity, no persistent hidden style or fill.
   const a=el.animate(frames,{duration:mode==='detail'?300:mode==='scroll'?680:650,delay,easing:'cubic-bezier(.18,.76,.25,1)',fill:'backwards'});
   active.set(el,a);const forget=()=>{if(active.get(el)===a)active.delete(el)};a.onfinish=forget;a.oncancel=forget;
 }
 function group(elements,mode){Array.from(elements).filter(el=>el instanceof HTMLElement&&!el.matches('.rl-atmosphere,.toast')).slice(0,7).forEach((el,i)=>reveal(el,i,mode))}
 const visibilityObserver=typeof IntersectionObserver!=='undefined'?new IntersectionObserver(entries=>{
  for(const e of entries){e.target.classList.toggle('rl-visible',e.isIntersecting);if(e.isIntersecting&&e.target.matches(revealTargets)){
    const parent=e.target.parentElement;const i=parent?Array.from(parent.children).indexOf(e.target):0;reveal(e.target,i,'scroll');
  }}
 },{threshold:0.06}):null;
 function watch(){
  for(const el of observed)if(!el.isConnected){visibilityObserver?.unobserve(el);observed.delete(el);stop(el)}
  for(const el of root.querySelectorAll(`${scenes},${revealTargets}`))if(!observed.has(el)){observed.add(el);if(visibilityObserver)visibilityObserver.observe(el);else el.classList.add('rl-visible')}
 }
 function route(){
  const surface=root.querySelector('.landing,.auth,.app'), main=root.querySelector('.workspace-main');
  const routeKey=main?.dataset.rlRoute||location.hash||'landing';
  if(surface!==lastSurface||routeKey!==lastRoute){
    clearMotion();clearLight();lastSurface=surface;lastRoute=routeKey;
    if(main){
      // New page contents, not the shell or the persistent navigation. Do not animate all table rows.
      const heading=main.querySelector('.page-heading');if(heading)group(heading.children,'route');
      const blocks=Array.from(main.children).filter(e=>!e.matches('.page-heading,.rl-atmosphere,.toast'));
      for(const [i,el] of blocks.slice(0,6).entries()){
        const collection=el.matches('.project-grid,.project-list,.metric-row,.feature-grid,.records-grid,.evidence-grid,.split,.assistant-layout,.integration-grid');
        if(collection){group(el.children,'route')}else reveal(el,i+1,'route');
      }
    }else if(surface?.matches('.landing')){
      group(surface.querySelector('.hero-copy')?.children||[],'hero');
      reveal(surface.querySelector('.hero-art'),2,'hero');
      group(surface.querySelector('.hero-art .trail')?.children||[],'hero');
    }else if(surface?.matches('.auth')){
      group(surface.querySelector('.auth-center')?.children||[],'hero');reveal(surface.querySelector('.auth-art'),1,'hero');
    }
  }
 }
 function schedule(){if(!observerFrame)observerFrame=requestAnimationFrame(()=>{observerFrame=0;watch();route()})}
 function paint(){frame=0;if(!enabled||!fine.matches||document.hidden||!pending)return;const {x,y,target}=pending;
  const card=target.closest(cards);if(card!==current){current?.classList.remove('rl-lit');current=card}
  if(current?.isConnected){const b=current.getBoundingClientRect();current.style.setProperty('--rl-x',`${x-b.left}px`);current.style.setProperty('--rl-y',`${y-b.top}px`);current.classList.add('rl-lit')}
 }
 function move(e){if(!enabled||!fine.matches||e.pointerType!=='mouse'||!(e.target instanceof Element))return;pending={x:e.clientX,y:e.clientY,target:e.target};if(!frame)frame=requestAnimationFrame(paint)}
 function press(e){if(!enabled||e.button!==0||!(e.target instanceof Element))return;const el=e.target.closest('.btn:not(:disabled),.icon-btn:not(:disabled),.project-card:not(:disabled)');if(!el)return;const b=el.getBoundingClientRect();el.style.setProperty('--rl-press-x',`${e.clientX-b.left}px`);el.style.setProperty('--rl-press-y',`${e.clientY-b.top}px`);el.classList.remove('rl-pressed');el.classList.add('rl-pressed')}
 function end(e){if(e.animationName==='rl-press-wave')e.target.classList.remove('rl-pressed')}
 function focus(e){ // If keyboard focus arrives during an entrance, reveal immediately.
  for(const el of active.keys())if(el===e.target||el.contains(e.target))stop(el);
 }
 function visibility(){html.classList.toggle('rl-paused',document.hidden);if(document.hidden){clearLight();clearMotion()}}
 function preference(){sync();window.dispatchEvent(new Event('redline-motion-change'))}
 const mutations=new MutationObserver(records=>{for(const r of records){if(r.type==='attributes'&&r.attributeName==='data-rl-detail'&&r.target.isConnected){for(const [i,child] of Array.from(r.target.children).slice(0,3).entries())reveal(child,i,'detail',true)}for(const n of r.addedNodes)if(n instanceof HTMLElement){if(n.matches('.chat-turn,.record-card,.toast'))reveal(n,0,'detail');for(const el of n.querySelectorAll('.chat-turn'))if(el.closest('.chat-scroll'))reveal(el,0,'detail')}}schedule()});
 mutations.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['data-rl-route','data-rl-detail']});
 sync();visibility();watch();route();
 reduce.addEventListener('change',preference);fine.addEventListener('change',preference);forced.addEventListener('change',preference);
 window.addEventListener('redline-motion-change',sync);window.addEventListener('hashchange',schedule);window.addEventListener('blur',clearLight);
 document.addEventListener('pointermove',move,{passive:true});document.addEventListener('pointerdown',press,{passive:true});document.addEventListener('animationend',end);document.addEventListener('focusin',focus);document.addEventListener('visibilitychange',visibility);html.addEventListener('pointerleave',clearLight);
 return()=>{clearLight();clearMotion();if(observerFrame)cancelAnimationFrame(observerFrame);mutations.disconnect();visibilityObserver?.disconnect();reduce.removeEventListener('change',preference);fine.removeEventListener('change',preference);forced.removeEventListener('change',preference);window.removeEventListener('redline-motion-change',sync);window.removeEventListener('hashchange',schedule);window.removeEventListener('blur',clearLight);document.removeEventListener('pointermove',move);document.removeEventListener('pointerdown',press);document.removeEventListener('animationend',end);document.removeEventListener('focusin',focus);document.removeEventListener('visibilitychange',visibility);html.removeEventListener('pointerleave',clearLight)};
}
