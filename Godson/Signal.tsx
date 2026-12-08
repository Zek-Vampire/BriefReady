import React, { useId } from "react";

/** A brief assembled from three evidence layers. SVG remains sharp at every viewport. */
export function Signal() {
  const id = useId().replace(/:/g, "");
  const trace = Array.from({ length: 24 }, (_, i) => {
    const points = Array.from({ length: 66 }, (_, j) => {
      const x = 5 + j * 3.2;
      const y = 11 + i * 4 + 23 * Math.sin(x / 45 + i / 10) * Math.sin(Math.PI*j/65);
      return (j ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1);
    });
    return <path key={i} d={points.join(" ")} />;
  });
  return <svg className="folio-art" viewBox="0 0 440 290" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={id+"sheet"} x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#4264bc"/><stop offset=".45" stopColor="#314888"/><stop offset="1" stopColor="#182e66"/>
      </linearGradient>
      <linearGradient id={id+"line"}><stop stopColor="#84ccff"/><stop offset=".5" stopColor="#d5c5ff"/><stop offset="1" stopColor="#76f5ef"/></linearGradient>
    </defs>
    <g className="folio-float">
    {[2,1,0].map(layer=><g key={layer} className={'folio-layer layer-'+layer}>
      <g transform={`matrix(1.08 .30 -.74 .78 147 ${40+layer*26})`}>
        <rect x="-12" y="-12" width="237" height="148" rx="9" fill={'url(#'+id+'sheet)'} stroke={layer===0?'#d6deff':'#8caaff'} strokeWidth="1.5"/>
        <rect width="213" height="112" rx="3" stroke="#afc9ff" strokeOpacity=".36"/>
        {layer===0?<g stroke={'url(#'+id+'line)'} strokeWidth="1.1">{trace}</g>:<path d="M4 100h200 M4 80h200 M4 60h200" stroke="#88b1ff" opacity=".65"/>}
        <path d="M2 123h24m4 0h12m135 0h31" stroke="#bdd3ff" strokeWidth="2"/>
      </g>
    </g>)}</g>
  </svg>;
}
