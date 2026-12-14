// Match the local DB identity used by smoke-test fixtures. Do not copy any
// provider bindings, local secrets or remote configuration into the Worker.
import {spawn,execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

const config=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
const {database_id,database_name}=config.d1_databases.find(x=>x.binding==='DB');
const dir=mkdtempSync('/tmp/briefready-audit-local-d1-worker-');
const env={...process.env,WRANGLER_SEND_METRICS:'false',XDG_CONFIG_HOME:dir};
const bin=resolve('node_modules/wrangler/bin/wrangler.js');
const local=['--local','--persist-to',dir,'--config',dir+'/wrangler.jsonc'];
let worker;
try {
  writeFileSync(dir+'/wrangler.jsonc',JSON.stringify({
    name:'local-worker-test',main:resolve('src/index.ts'),compatibility_date:config.compatibility_date,
    vars:{BRIEFREADY_CSRF_SECRET:randomBytes(32).toString('hex')},
    d1_databases:[{binding:'DB',database_id,database_name,migrations_dir:resolve('migrations')}]
  }),{mode:0o600});
  execFileSync(process.execPath,[bin,'d1','migrations','apply',database_name,...local],{cwd:dir,env,stdio:['ignore','ignore','inherit']});
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=String(socket.address().port);
  await new Promise(resolve=>socket.close(resolve));
  const base='http://127.0.0.1:'+port;
  worker=spawn(process.execPath,[bin,'dev',...local,'--ip','127.0.0.1','--port',port],{cwd:dir,env,stdio:['ignore','ignore','inherit']});
  for(let i=0;;i++){
    if(i===150||worker.exitCode!==null)throw Error('Local Worker did not start');
    if(await fetch(base+'/api/health').then(r=>r.ok,()=>false))break;
    await sleep(200);
  }
  const child=spawn('npm',['run','test:worker'],{stdio:'inherit',env:{...env,
    BRIEFREADY_TEST_URL:base,BRIEFREADY_TEST_D1_PERSIST:dir}});
  const [status]=await once(child,'exit');
  process.exitCode=status??1;
} finally {
  if(worker && worker.exitCode===null && !worker.signalCode){
    const done=once(worker,'exit');
    worker.kill();
    await done;
  }
  rmSync(dir,{recursive:true,force:true,maxRetries:5});
}
