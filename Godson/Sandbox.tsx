import React,{useState} from 'react';
const features:[string,number][]=[['Product catalogue',2],['Online purchasing',4],['Customer accounts',3],['Inventory dashboard',5],['Order tracking',3],['Subscriptions',4]];
export function Sandbox(){
  const [picks,setPicks]=useState<string[]>([]);
  const weight=features.reduce((sum,[name,n])=>sum+(picks.includes(name)?n:0),0);
  return <details><summary>Explore a storefront scope</summary><p className="risk">Compare possible features before approval. Points show relative complexity, independent of time and cost.</p><div className="choices">{features.map(([name,n])=><button key={name} aria-pressed={picks.includes(name)} onClick={()=>setPicks(old=>old.includes(name)?old.filter(x=>x!==name):[...old,name])}>{name} · {n}</button>)}</div><p aria-live="polite">{weight} / 21 points · {picks.length} possibilities selected</p>{picks.includes('Online purchasing')&&!picks.includes('Customer accounts')&&<p>Clarify whether guest checkout is acceptable.</p>}</details>
}
