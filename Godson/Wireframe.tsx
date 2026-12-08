import React, {memo, useId, useMemo, useSyncExternalStore} from "react";

// Shape the crest, ripple frequency, twist and distance between evidence layers.
const surfaces = {
  library: [0.22,0.66,5,0,27],
  login: [0.52,0.48,3,0.5,23], register: [0.35,0.28,6,-0.8,21],
  new: [0.24,0.32,4,-0.3,30], analysis: [0.7,0.32,6,1,18],
  sources: [0.43,0.7,3,-0.4,31], intelligence: [0.6,0.5,9,0.3,20],
  assistant: [0.3,0.47,7,-1,22], clarify: [0.64,0.64,4,-1,25],
  scope: [0.3,0.26,8,1,16], planning: [0.75,0.46,4,0.8,27],
  acceptance: [0.5,0.25,5,-0.6,18], brief: [0.45,0.48,3,0,14],
  history: [0.2,0.76,7,0.65,26], workbench: [0.62,0.6,6,-0.5,24],
} as const;

const motion = () => window.matchMedia("(prefers-reduced-motion: reduce)");
function subscribe(fn:()=>void) {
  const query=motion();
  query.addEventListener("change",fn);
  return ()=>query.removeEventListener("change",fn);
}
function makePath(shape:readonly number[],layer:number,phase:number) {
  const [cx,cy,frequency,twist,gap]=shape;
  const point=(u:number,v:number)=>{
    const crest=49*Math.exp(-((u-cx)**2/.14+(v-cy)**2/.26));
    const edge=Math.max(Math.abs(2*u-1),Math.abs(2*v-1))**2;
    const wave=phase*edge*6*Math.sin(3.5*v+u*3+layer*.6);
    const x=221+(u-v)*171+twist*(u*v-.25)*22;
    const y=66+(u+v)*65+layer*gap-crest-16*Math.sin(u*frequency+v*2.4)+wave;
    return x.toFixed(1)+","+y.toFixed(1);
  };
  const lines:string[]=[];
  for(const [count,alongU] of [[38,true],[18,false]] as const){
    for(let i=0;i<count;i++){
      const fixed=i/(count-1);
      lines.push(Array.from({length:30},(_,j)=>{
        const t=j/29;
        return (j?"L":"M")+point(alongU?t:fixed,alongU?fixed:t);
      }).join(""));
    }
  }
  return lines.join("");
}
export const Wireframe=memo(function Wireframe({variant="library",stage=0}:{variant?:string;stage?:number}){
  const id=useId().replace(/:/g,"");
  const reduced=useSyncExternalStore(subscribe,()=>motion().matches,()=>true);
  const shape=surfaces[variant as keyof typeof surfaces]??surfaces.library;
  const layers=useMemo(()=>[2,1,0].map(layer=>({
    layer,rest:makePath(shape,layer,0),
    frames:reduced?null:[-1,1].map(phase=>makePath(shape,layer,phase)),
  })),[shape,reduced]);
  return <svg className="prism" data-surface={variant} viewBox="0 0 450 270" aria-hidden="true">
    <defs><linearGradient id={id+"ink"} x2="1" y2=".3"><stop stopColor="#ff896e"/><stop offset=".42" stopColor="#ffd3ac"/><stop offset=".76" stopColor="#c3a6ff"/><stop offset="1" stopColor="#8dd4f7"/></linearGradient></defs>
    {layers.map(({layer,rest,frames})=><g key={layer} className={stage===2-layer?"mesh lit":"mesh"}><path d={rest} fill="none" stroke={'url(#'+id+'ink)'} strokeWidth=".9">
      {frames&&<animate attributeName="d" values={[frames[0],frames[1],frames[0]].join(";")} dur="7s" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1" repeatCount="indefinite"/>}
    </path></g>)}
  </svg>;
});
