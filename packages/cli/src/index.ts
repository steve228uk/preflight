#!/usr/bin/env bun
import { PreflightCore } from '@preflight/core';
import { version as cliVersion } from '../package.json';
import { credentials, defaultHome, startServer, VERSION } from '@preflight/server';
import { readFileSync, writeFileSync, unlinkSync, mkdirSync, existsSync, copyFileSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { api, ensureDaemon, desktopSession, cliCommand, cliPort, stopDaemon } from './daemon';
import { currentReview } from './review';
import { importBitbucketPr } from './snapshot-tools';
import { hookWithTimeout } from './hooks';
import { assets as embeddedAssets } from './assets';
import { decodeWebAssets, loadWebAssets } from '../../server/src/assets';

function argsParse(args:string[]) {const positional:string[]=[], flags:Record<string,string|boolean>={};for(let i=0;i<args.length;i++){if(args[i].startsWith('--')){const [key,value]=args[i].slice(2).split('=',2);flags[key]=value??(args[i+1]&&!args[i+1].startsWith('--')?args[++i]:true);}else positional.push(args[i]);}return {positional,flags};}
const out=(data:unknown)=>process.stdout.write(JSON.stringify(data,null,2)+'\n');
function localAssets(){return Object.keys(embeddedAssets).length?decodeWebAssets(embeddedAssets):loadWebAssets(resolve(import.meta.dir,'../../web/dist'));}
function help(){process.stdout.write(`Preflight ${cliVersion} — local branch review\n\npreflight serve [--port 4848]\npreflight stop [--port 4848]\npreflight add [path] [--base main] [--scope committed|working]\npreflight import-pr <bitbucket-pr-url>\npreflight open [review-id]\npreflight ls\npreflight capture [review-id]\npreflight check [review-id]  (exit 0 approved, 1 waiting, 2 error)\npreflight export [review-id] [--output path]\npreflight import-json <path> [--cwd path] [--base main]\npreflight install [claude|codex] [--output directory]\npreflight mcp\npreflight hook <stop|pre-tool>\n\nPREFLIGHT_HOME and PREFLIGHT_PORT select isolated state and port.\n`);}
export async function main(argv=process.argv.slice(2)) {
  const command=argv.shift()||'help',{positional,flags}=argsParse(argv);if(flags.port)process.env.PREFLIGHT_PORT=String(flags.port);
  if(command==='help'||command==='--help'||command==='-h'){help();return;}
  if(command==='--version'||command==='version'){process.stdout.write(cliVersion+'\n');return;}
  if(command==='hook'){const deadline=setTimeout(()=>{out({});process.exit(0);},1450);let input={};try{const text=await Bun.stdin.text();if(text.length<=1024*1024)input=JSON.parse(text||'{}');}catch{}out(await hookWithTimeout(positional[0]||'stop',input));clearTimeout(deadline);return;}
  if(command==='desktop-session'){out(await desktopSession(flags['lifetime-pipe']===true));return;}
  if(command==='desktop-terminal-dir') {
    const reviewId = positional[0];
    if (!reviewId || !/^rev_[a-f0-9-]{36}$/.test(reviewId)) throw Error('Invalid review.');
    const {port, session} = await desktopSession();
    const review = await fetch(`http://127.0.0.1:${port}/api/v1/reviews/${reviewId}`, {
      redirect:'error', signal:AbortSignal.timeout(5000), headers:{Cookie:'preflight_session='+session},
    });
    await review.body?.cancel();
    if (!review.ok) throw Error('Review unavailable.');
    const directory = join(defaultHome(), 'terminal-workspaces', reviewId);
    mkdirSync(directory, {recursive:true, mode:0o700});
    out({directory});
    return;
  }
  if(command==='stop') {
    const stopped=await stopDaemon();
    process.stdout.write(stopped ? `Stopped Preflight on port ${cliPort()}.\n` : `No Preflight daemon is running on port ${cliPort()}.\n`);
    return;
  }
  if(command==='serve') {
    let stopping=false;
    const desktopOwnerPid = Number(flags['desktop-owner'] || 0);
    if (flags['desktop-owner'] && (!Number.isSafeInteger(desktopOwnerPid) || desktopOwnerPid<=1)) throw Error('Invalid desktop owner.');
    const [mcpCommand,...mcpArgs] = cliCommand(['mcp']);
    const home=defaultHome(),daemon=startServer({home,port:cliPort(),assets:localAssets(),onShutdown:()=>void cleanup(),allowedHosts:typeof flags['allow-host']==='string'?flags['allow-host'].split(','):[],mcpLaunch:{command:mcpCommand!,args:mcpArgs}}),metadata=join(home,`daemon-${daemon.port}.json`);
    writeFileSync(metadata,JSON.stringify({pid:process.pid,port:daemon.port,version:VERSION,instance:daemon.shutdownInstance,...(desktopOwnerPid ? {desktopOwnerPid} : {})}),{mode:0o600});
    async function cleanup() {
      if (stopping) return;
      stopping=true;
      await daemon.drain();
      try { if (JSON.parse(readFileSync(metadata,'utf8')).instance===daemon.shutdownInstance) unlinkSync(metadata); } catch {}
      process.exit(0);
    }
    if (desktopOwnerPid) {
      // The native application is the sole pipe writer. The kernel delivers EOF
      // even when macOS force-quits it before any application exit handler runs.
      process.stdin.once('end',cleanup);
      process.stdin.once('error',cleanup);
      process.stdin.resume();
    }
    process.on('SIGTERM',cleanup);process.on('SIGINT',cleanup);
    if(!flags.daemon)process.stderr.write(`Preflight listening at http://127.0.0.1:${daemon.port}\n`);return;
  }
  if(command==='mcp'){const {runMcp}=await import('./mcp');await runMcp();return;}
  if(command==='install'&&!positional[0]){const source=import.meta.path.includes('$bunfs')?process.execPath:resolve(import.meta.dir,'../../../dist/preflight');if(!existsSync(source))throw Error('Run bun run build before installing the executable.');const directory=resolve(String(flags.output||join(defaultHome(),'bin')));mkdirSync(directory,{recursive:true,mode:0o700});const target=join(directory,'preflight');if(resolve(source)!==target)copyFileSync(source,target);chmodSync(target,0o755);out({executable:target,pathHint:`Add ${directory} to PATH. Shell profiles were not changed.`});return;}
  if(command==='install'){const platform=positional[0];if(!['claude','codex'].includes(platform))throw Error('Choose claude or codex.');const destination=resolve(String(flags.output||`.preflight-install/${platform}`));mkdirSync(destination,{recursive:true});
    const command=process.execPath, script=import.meta.path;
    const mcp={mcpServers:{preflight:{command,env:{PREFLIGHT_AGENT_NAME:platform==='claude'?'Claude':'Codex'},args:script.includes('$bunfs')?['mcp']:[script,'mcp']}}};
    writeFileSync(join(destination,platform==='claude'?'.mcp.json':'mcp-config.json'),JSON.stringify(mcp,null,2)+'\n');
    writeFileSync(join(destination,'README.md'),`# Preflight ${platform} integration\n\nThis generated configuration is an opt-in installation artifact. It has not modified your existing ${platform} settings.\n\nUse the separate plugins/${platform} package for the skill and hooks. Launch MCP with preflight mcp; hooks with preflight hook stop and preflight hook pre-tool. Hooks fail open after 1.5 seconds.\n`);
    out({platform,directory:destination,changedUserConfiguration:false});return;
  }
  if(command==='import-json'){if(!positional[0])throw Error('Supply a JSON path.');const core=new PreflightCore({home:defaultHome()});try{out(await core.importJson({path:resolve(positional[0]),cwd:flags.cwd?resolve(String(flags.cwd)):undefined,baseRef:typeof flags.base==='string'?flags.base:undefined}));}finally{core.close();}return;}
  if(command==='import-pr'){
    if(positional.length !== 1) throw Error('Supply the Bitbucket Cloud pull request URL.');
    out(await importBitbucketPr(positional[0]!));
    return;
  }
  if(command==='add'){out(await api('/reviews',{method:'POST',data:{cwd:resolve(positional[0]||'.'),baseRef:flags.base,scope:flags.scope,title:flags.title}}));return;}
  if(command==='ls'){out(await api('/reviews'));return;}
  if(command==='open'){
    await ensureDaemon();
    const origin='http://127.0.0.1:'+cliPort();
    const url=new URL('/bootstrap',origin);
    const params=new URLSearchParams({token:credentials().bootstrapToken});
    if(positional[0]) params.set('review',positional[0]);
    url.hash=params.toString();
    const opener=process.platform==='darwin'?'open':process.platform==='win32'?'explorer.exe':'xdg-open';
    try {
      const child=Bun.spawn([opener,url.href],{stdin:'ignore',stdout:'ignore',stderr:'ignore'});
      if(await child.exited!==0) throw Error();
    } catch {
      const path=positional[0] ? '/reviews/'+encodeURIComponent(positional[0]) : '/reviews';
      throw Error(`Could not open the default browser. In a browser already signed in, open ${origin}${path}. To sign in, run preflight open from a desktop session with a default browser.`);
    }
    process.stdout.write(`Opened Preflight at ${origin}\n`);
    return;
  }
  if(['check','export','capture'].includes(command)){const id=await currentReview(positional[0]),result=await api(`/reviews/${encodeURIComponent(id)}/${command==='capture'?'capture':command}`,command==='capture'?{method:'POST',data:{}}:{});if(command==='export'&&flags.output)writeFileSync(resolve(String(flags.output)),typeof result==='string'?result:JSON.stringify(result,null,2)+'\n');else if(command==='export'&&typeof result==='string')process.stdout.write(result);else out(result);if(command==='check'&&!result.ok)process.exitCode=1;return;}
  throw Error(`Unknown command: ${command}. Run preflight help.`);
}
if(import.meta.main)main().catch(error=>{process.stderr.write(`preflight: ${error.message}\n`);process.exitCode=2;});
