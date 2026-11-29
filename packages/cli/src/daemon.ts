import { credentials, daemonStopProof, desktopDaemonProof, defaultHome, DEFAULT_PORT, tokenIdentity, VERSION } from '@preflight/server';
import { fstatSync, readFileSync, writeFileSync, unlinkSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

export const cliPort=()=>{const value=Number(process.env.PREFLIGHT_PORT||DEFAULT_PORT);if(!Number.isInteger(value)||value<1||value>65535)throw Error('PREFLIGHT_PORT must be a valid TCP port');return value;};
type DaemonHealth = {version:string; tokenIdentity:string; shutdownInstance?:string};
const manualStop = 'Stop the earlier preflight serve process in its terminal or process manager, then run preflight open.';

async function probe(port:number):Promise<DaemonHealth|null> {
  let response:Response;
  try {
    response=await fetch(`http://127.0.0.1:${port}/health`,{signal:AbortSignal.timeout(1000),redirect:'error',headers:{Connection:'close'}});
  } catch (error:any) {
    if (['ECONNREFUSED','ConnectionRefused'].includes(error.code) || error.cause?.code==='ECONNREFUSED') return null;
    throw Error(`Could not verify the service on port ${port}. Check the running process or choose another PREFLIGHT_PORT.`);
  }
  const value = response.ok ? await response.json().catch(()=>null) as Partial<DaemonHealth>|null : null;
  if (!value || typeof value.version!=='string' || !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(value.version) ||
      typeof value.tokenIdentity!=='string' || !/^[a-f0-9]{16}$/.test(value.tokenIdentity)) {
    throw Error(`Port ${port} is occupied by an unrecognized service. Choose a different PREFLIGHT_PORT.`);
  }
  return value as DaemonHealth;
}

function belongsToHome(result:DaemonHealth,home:string) {
  if (!existsSync(join(home,'credentials.json')) || result.tokenIdentity!==tokenIdentity(credentials(home).agentToken)) {
    throw Error('Port is occupied by a different Preflight installation. Check PREFLIGHT_HOME and PREFLIGHT_PORT.');
  }
}

export async function health(home=defaultHome(),port=cliPort(),desktopLaunch=false) {
  let result=await probe(port);
  if (desktopLaunch && result) {
    belongsToHome(result,home);
    let record;
    try { record=JSON.parse(readFileSync(join(home,`daemon-${port}.json`),'utf8')); } catch {}
    if (record?.instance && record.instance===result.shutdownInstance && record.port===port &&
        Number.isSafeInteger(record.desktopOwnerPid) && record.desktopOwnerPid>1 && !alive(record.desktopOwnerPid)) {
      // Reopening immediately can race the previous owner's pipe EOF and drain.
      // Only wait for the exact observed instance; another launcher may win startup.
      for (let attempt=0;attempt<80 && result?.shutdownInstance===record.instance;attempt++) {
        await Bun.sleep(100);
        result=await probe(port);
      }
      if (result?.shutdownInstance===record.instance) throw Error('The previous desktop daemon is still shutting down. Try opening Preflight again shortly.');
    }
  }
  if (!result) return null;
  belongsToHome(result,home);
  if (result.version!==VERSION) throw Error(`Preflight ${result.version} is running on port ${port}. ${result.shutdownInstance ? 'Run preflight stop, then preflight open.' : manualStop}`);
  return result;
}

export async function stopDaemon(home=defaultHome(),port=cliPort()) {
  const running=await probe(port);
  if (!running) return false;
  belongsToHome(running,home);
  const instance=running.shutdownInstance;
  if (typeof instance!=='string' || !/^[a-f0-9]{48}$/.test(instance)) throw Error(`This server does not support preflight stop. ${manualStop}`);
  const metadataFile=join(home,`daemon-${port}.json`);
  let recorded;
  try { recorded=JSON.parse(readFileSync(metadataFile,'utf8')); } catch {}
  if (recorded?.instance!==instance || recorded.port!==port) throw Error('Cannot verify this daemon against the local instance record. Stop it in its terminal or process manager.');
  const response=await fetch(`http://127.0.0.1:${port}/api/v1/daemon/stop`,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(3000),
    headers:{'X-Preflight-Stop':daemonStopProof(credentials(home).bootstrapToken,instance,port),Connection:'close'},
  });
  const receipt=response.status===202 ? await response.json().catch(()=>null) as {stopping?:boolean;instance?:string}|null : null;
  if (!receipt?.stopping || receipt.instance!==instance) throw Error('The daemon did not accept the stop request. Check the running Preflight instance.');
  for (let attempt=0;attempt<60;attempt++) {
    // The owner removes its own instance marker after draining in-flight work.
    try {
      if (JSON.parse(readFileSync(metadataFile,'utf8')).instance!==instance) return true;
    } catch (error:any) {
      if (error.code==='ENOENT') return true;
      throw Error('Shutdown accepted, but its completion could not be verified.');
    }
    await Bun.sleep(100);
  }
  throw Error('Shutdown is waiting for active requests to finish. Check the daemon before restarting.');
}
function alive(pid:number){try{process.kill(pid,0);return true;}catch(error:any){return error.code==='EPERM';}}
export function cliCommand(args:string[]) {return import.meta.path.includes('$bunfs')?[process.execPath,...args]:[process.execPath,join(import.meta.dir,'index.ts'),...args];}
export async function ensureDaemon({home=defaultHome(),port=cliPort(),desktopOwnerPid=0}={}) {
  const ready=()=>health(home,port,desktopOwnerPid>0);
  if(await ready())return;
  mkdirSync(home,{recursive:true,mode:0o700});const lock=join(home,`startup-${port}.json`),nonce=randomUUID();
  let acquired=false;
  for(let attempt=0;attempt<60&&!acquired;attempt++) {
    try{writeFileSync(lock,JSON.stringify({pid:process.pid,nonce,at:Date.now()}),{flag:'wx',mode:0o600});acquired=true;}
    catch(error:any){if(error.code!=='EEXIST')throw error;try{const previous=readFileSync(lock,'utf8'),info=JSON.parse(previous);if(!alive(info.pid)&&readFileSync(lock,'utf8')===previous)unlinkSync(lock);}catch(error:any){if(error instanceof SyntaxError){try{const stale=readFileSync(lock,'utf8');if(Date.now()-statSync(lock).mtimeMs>10000&&readFileSync(lock,'utf8')===stale)unlinkSync(lock);}catch{}}else if(error.code!=='ENOENT')throw error;}
      if(await ready())return;await Bun.sleep(100);}
  }
  if(!acquired)throw Error('Another Preflight startup is still running. Try again shortly.');
  try {
    if(await ready())return;
    const args=['serve','--daemon'];
    if (desktopOwnerPid) args.push('--desktop-owner='+desktopOwnerPid);
    const child=Bun.spawn(cliCommand(args),{stdin:desktopOwnerPid?'inherit':'ignore',stdout:'ignore',stderr:'ignore',env:{...process.env,PREFLIGHT_HOME:home,PREFLIGHT_PORT:String(port)}});child.unref();
    for(let attempt=0;attempt<80;attempt++){if(await ready())return;if(child.exitCode!==null)throw Error(`Preflight daemon exited (${child.exitCode}). Run preflight serve to see the error.`);await Bun.sleep(100);}
    throw Error('Preflight did not become ready. Run preflight serve to diagnose.');
  } finally {try{if(JSON.parse(readFileSync(lock,'utf8')).nonce===nonce)unlinkSync(lock);}catch{}}
}
// Only the native launcher consumes this response. Keep secrets out of terminal output,
// process arguments, environment variables, bootstrap URLs and the renderer.
export async function desktopSession(owned=false) {
  const pipe = fstatSync(1);
  if (!pipe.isFIFO() && !pipe.isSocket()) throw Error('Open the Preflight desktop application.');
  const home = defaultHome(), port = cliPort();
  if (owned) {
    const input = fstatSync(0);
    if (!input.isFIFO() && !input.isSocket()) throw Error('Missing desktop lifetime pipe.');
  }
  await ensureDaemon({home, port, desktopOwnerPid: owned ? process.ppid : 0});
  const challenge = randomBytes(32).toString('hex');
  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    redirect: 'error', signal: AbortSignal.timeout(2000),
    headers: {'X-Preflight-Desktop-Challenge': challenge},
  });
  const identity = response.ok ? await response.json() as {desktopProof?: string} : null;
  const owner = credentials(home);
  if (identity?.desktopProof !== desktopDaemonProof(owner.bootstrapToken, port, challenge)) {
    throw Error('Could not verify the desktop daemon. Stop the previous Preflight daemon before reopening the app.');
  }
  return {port, session: owner.sessionToken};
}

export async function api(path:string,{method='GET',data,timeout=20000,sessionId,agentName}:{method?:string;data?:unknown;timeout?:number;sessionId?:string;agentName?:string}={}) {
  const home=defaultHome(),port=cliPort();await ensureDaemon({home,port});
  const response=await fetch(`http://127.0.0.1:${port}/api/v1${path}`,{method,headers:{Authorization:`Bearer ${credentials(home).agentToken}`,'Content-Type':'application/json','X-Preflight-Agent':agentName||process.env.PREFLIGHT_AGENT_NAME||'Preflight CLI','X-Preflight-Session':sessionId||process.env.PREFLIGHT_SESSION_ID||'default'},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(timeout)});
  const result=response.headers.get('content-type')?.includes('application/json')?await response.json() as any:await response.text();if(!response.ok)throw Object.assign(Error(result.error||`HTTP ${response.status}`),{status:response.status});return result;
}
