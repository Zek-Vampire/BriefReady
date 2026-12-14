// Exercise the production React hook against deterministic local HTTP outcomes.
// The Worker itself is exercised separately by semantic-lifecycle.test.mjs.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';

const bundle=await build({stdin:{resolveDir:resolve('Godson'),contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {useIntelligence} from './useProject';
let ui, status='running', starts=0, steps=0, mode='offline', release;
const projection=()=>({run:{mode:'semantic',id:'run',status},counts:{quality_average:0},findings:[],stale:false});
window.fetch=async path=>{
  if(path.endsWith('/csrf'))return Response.json({token:'fixture'});
  if(path.endsWith('/meta'))return Response.json({});
  if(path.endsWith('/latest'))return Response.json(projection());
  if(path.endsWith('/analysis')){starts++;status='running';return Response.json(projection(),{status:202})}
  if(path.endsWith('/cancel')){status='cancelled';return Response.json({})}
  if(!path.endsWith('/step'))throw Error('unexpected route');
  steps++;
  if(mode==='offline')throw Error('disconnected');
  if(mode==='blocked')return new Promise(resolve=>{release=()=>resolve(Response.json({status:'running'}))});
  if(mode==='stale'){status='stale';return Response.json({detail:'Evidence changed'},{status:409})}
  status=steps===2?'running':'succeeded';
  return Response.json({status,semantic:{stage:status==='running'?'classification':'complete',coverage:{classified:1,candidates:1}}});
};
function Panel({token}){ui=useIntelligence(token,1);return null}
const root=createRoot(document.querySelector('main'));
const render=token=>root.render(React.createElement(Panel,{token}));
const wait=async predicate=>{
 for(let i=0;i<200;i++){await new Promise(r=>setTimeout(r,10));if(predicate())return}
 throw Error('timed out waiting for '+predicate);
};
async function test(){
 render('first');
 await wait(()=>ui&&!ui.loading);
 await ui.runAnalysis('semantic');
 await wait(()=>ui.error.includes('server could not be reached')&&!ui.busy&&ui.latest.run.status==='running');
 mode='resume';
 await ui.continueAnalysis();
 await wait(()=>ui.latest.run.status==='succeeded'&&!ui.busy);
 if(starts!==1||steps!==3)throw Error('automatic retry or progress mismatch');
 mode='stale';
 await ui.runAnalysis('semantic');
 await wait(()=>ui.latest.run.status==='stale'&&ui.error==='Evidence changed');
 mode='blocked';
 const pending=ui.runAnalysis('semantic');
 await wait(()=>release&&ui.latest.run.status==='running');
 await ui.cancelAnalysis();
 release();
 await pending;
 await wait(()=>ui.latest.run.status==='cancelled'&&!ui.busy&&!ui.error);
 release=null;
 const old=ui.runAnalysis('semantic');
 await wait(()=>release&&ui.busy);
 status='succeeded';
 render('second');
 await wait(()=>!ui.busy&&ui.latest?.run.status==='succeeded');
 const count=steps;
 release();
 await old;
 if(steps!==count||ui.error)throw Error('old request resumed');
}
test().then(()=>document.title='PASS').catch(e=>document.title=e.message);
`},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
const dir=mkdtempSync('/tmp/briefready-hook-');
try{
  writeFileSync(dir+'/hook.js',bundle.outputFiles[0].text);
  writeFileSync(dir+'/index.html','<main></main><script src="hook.js"></script>');
  const dom=execFileSync('google-chrome',['--headless','--disable-background-networking','--disable-sync',
    '--no-first-run','--user-data-dir='+dir+'/profile','--virtual-time-budget=6000','--dump-dom','file://'+dir+'/index.html'],
    {encoding:'utf8',timeout:25000,stdio:['ignore','pipe','inherit']});
  assert.match(dom,/<title>PASS<\/title>/);
  console.log('React semantic progress, interrupted step, resume, stale, cancellation and project switch passed');
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:5})}
