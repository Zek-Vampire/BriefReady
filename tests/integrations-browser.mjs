import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
import { build } from 'esbuild';
import { resolve } from 'node:path';
export async function browserSource() {
  return (
    await build({
      stdin: {
        loader: 'tsx',
        resolveDir: resolve('Godson'),
        contents: `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {Integrations} from './Integrations'
import {apiRequest} from './api'
const render=createRoot(document.querySelector('main'))
// Replace only the third-party authorization screen. Exercise the actual callback.
const original=window.open.bind(window);window.open=()=>{let popup;return {get closed(){return Boolean(popup?.closed)},close(){popup?.close()},location:{replace(url){
 const u=new URL(url)

 popup=original('/api/integrations/callback/github?code=fixture&state='+u.searchParams.get('state'),'_blank')
}}}}
async function main(){
 const password='Local-Only-Password!'
 await apiRequest('/api/v1/account/signup','POST',{handle:'browserfixture',password})
 const p=await apiRequest('/api/projects','POST',{name:'UI fixture',source:'Build a summer landing page for mobile and desktop.'})
 const q=await apiRequest('/api/projects','POST',{name:'Other fixture',source:'Build another website for clients.'})
 window.display=(switchProject=false)=>{
 const project=switchProject?q:p
 render.render(<Integrations key={project.token} p={project}/>)
 }
 window.project=p
}
main().catch(e=>document.body.innerText=e.message)
`,
      },
      bundle: true,
      write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
  ).outputFiles[0].text;
}
export async function journey(base, dir, approve, closeIssue) {
  const chrome = spawn(
    'google-chrome',
    [
      '--headless',
      '--disable-popup-blocking',
      '--disable-background-networking',
      '--disable-sync',
      '--no-first-run',
      '--user-data-dir=' + dir,
      '--remote-debugging-pipe',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const pending = new Map();
  let buf = '',
    id = 0,
    sid;
  chrome.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    const frames = (buf + chunk).split('\0');
    buf = frames.pop();
    for (const frame of frames) {
      const m = JSON.parse(frame);
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    }
  });
  function call(method, params = {}, sessionId = sid) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('timeout ' + method)), 15000);
      pending.set(++id, (m) => {
        clearTimeout(timer);
        m.error ? reject(Error(m.error.message)) : resolve(m.result);
      });
      chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
  async function run(expression) {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception.description);
    return r.result.value;
  }
  try {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    sid = (await call('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await call('Page.navigate', { url: base + 'fixture' });
    const step = async (expr, condition) => {
      await run(expr);
      for (let i = 0; i < 120; i++) {
        await sleep(100);
        if (await run(condition)) return;
      }
      throw Error(condition + ' ' + (await run('document.body.innerText')).slice(0, 1400));
    };
    await sleep(500);
    await step('0', '!!window.project');
    await approve(await run('project.token'), await run('project.rows[0].id'));
    await step(
      `project.rows[0].lifecycle='Confirmed';display();
window.press=t=>[...document.querySelectorAll('button')].find(b=>b.innerText.startsWith(t))?.click()
window.pass=()=>{const e=document.querySelector('dialog[open] input[type=password]');e.value='Local-Only-Password!';e.form.requestSubmit()}
window.has=t=>document.body.innerText.includes(t)`,
      "has('Connect GitHub') && has('Automatic sync is off')",
    );
    const click = async (t, condition, password = true) => {
      const press = 'press(' + JSON.stringify(t) + ')';
      if (password) {
        await step(press, "!!document.querySelector('dialog[open] input[type=password]')");
        await step('pass()', condition);
      } else await step(press, condition);
    };
    await click('Connect GitHub', "has('Use org/')");
    await call('Page.bringToFront');
    await click('Use org/', "has('Preview issue')");
    await run(
      "const select=document.querySelectorAll('select')[1];select.selectedIndex=1;select.dispatchEvent(new Event('change',{bubbles:true}))",
    );
    await click('Preview issue', "has('Confirm and publish')", false);
    await click('Confirm and publish', "has('Reconcile') && !document.querySelector('a')");
    await click('Reconcile', "!!document.querySelector('a') && has('open')", false);
    await closeIssue();
    await click('Sync status', "has('done')", false);
    await click('Enable auto-sync', "has('Automatic status sync: on')");
    await click('Disable auto-sync', "has('Automatic status sync: off')");
    await click('Disconnect', "has('Disconnected')");
    await step('display(true)', "has('Connect GitHub') && !has('org/') && !document.querySelector('a')");
  } finally {
    const done = once(chrome, 'exit');
    chrome.kill();
    await done;
  }
}
