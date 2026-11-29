import { test,expect } from 'bun:test';
import { VERSION } from '@preflight/server';
import { mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('concurrent startup recovers stale lock and reuses one daemon',async()=>{
 const home=mkdtempSync(join(tmpdir(),'preflight-daemon-')),probe=Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('')});const port=probe.port!;probe.stop(true);
 const env={...process.env,PREFLIGHT_HOME:home,PREFLIGHT_PORT:String(port)};writeFileSync(join(home,`startup-${port}.json`),JSON.stringify({pid:2147483647,nonce:'stale',at:0}));let pid:number|undefined;
 try{const children=Array.from({length:3},()=>Bun.spawn([process.execPath,join(import.meta.dir,'index.ts'),'ls'],{env,stdout:'pipe',stderr:'pipe'}));for(const child of children){const code=await child.exited;expect(await new Response(child.stderr).text()).toBe('');expect(code).toBe(0);expect(JSON.parse(await new Response(child.stdout).text())).toEqual([]);}pid=JSON.parse(readFileSync(join(home,`daemon-${port}.json`),'utf8')).pid;expect(pid).toBeGreaterThan(0);expect((await (await fetch(`http://127.0.0.1:${port}/health`)).json() as any).version).toBe(VERSION);
 }finally{if(!pid)try{pid=JSON.parse(readFileSync(join(home,`daemon-${port}.json`),'utf8')).pid;}catch{}if(pid)try{process.kill(pid,'SIGTERM');}catch{}await Bun.sleep(100);rmSync(home,{recursive:true,force:true});}
},15000);

test('operator stop verifies home and instance, drains an event stream, and keeps owner bootstrap secret on opener failure', async () => {
  const {credentials,daemonStopProof} = await import('@preflight/server');
  const {stopDaemon} = await import('./daemon');
  const {existsSync,mkdirSync,chmodSync} = await import('node:fs');
  const home=mkdtempSync(join(tmpdir(),'preflight-stop-'));
  const probe=Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('')});
  const port=probe.port!, address='http://127.0.0.1:'+port;
  probe.stop(true);
  const env={...process.env,PREFLIGHT_HOME:home,PREFLIGHT_PORT:String(port)};
  const metadata=join(home,`daemon-${port}.json`);
  const child=Bun.spawn([process.execPath,join(import.meta.dir,'index.ts'),'serve'],{env,stdout:'ignore',stderr:'ignore'});
  try {
    for (let i=0;i<100&&!existsSync(metadata);i++) await Bun.sleep(40);
    expect(existsSync(metadata)).toBe(true);
    const local=credentials(home);
    const invalidProofs: HeadersInit[] = [
      {Authorization:'Bearer '+local.agentToken},
      {Cookie:'preflight_session='+local.sessionToken},
      {'X-Preflight-Stop':daemonStopProof(local.bootstrapToken,'stale-instance',port)},
    ];
    for (const headers of invalidProofs) {
      const reply=await fetch(address+'/api/v1/daemon/stop',{method:'POST',headers});
      expect(reply.status).toBe(403);
    }
    const other=join(home,'other');
    await expect(stopDaemon(other,port)).rejects.toThrow('different Preflight installation');
    expect(existsSync(other)).toBe(false);
    const saved=readFileSync(metadata,'utf8');
    writeFileSync(metadata,JSON.stringify({port,instance:'another-process',pid:process.pid}));
    await expect(stopDaemon(home,port)).rejects.toThrow('Cannot verify');
    writeFileSync(metadata,saved);
    const emptyPath=join(home,'no-opener');
    mkdirSync(emptyPath);
    for (const name of ['open','xdg-open','explorer.exe']) {
      const stub=join(emptyPath,name);
      writeFileSync(stub,'#!/bin/sh\nexit 1\n');chmodSync(stub,0o755);
    }
    const open=Bun.spawn([process.execPath,join(import.meta.dir,'index.ts'),'open'],{env:{...env,PATH:emptyPath},stdout:'pipe',stderr:'pipe'});
    expect(await open.exited).toBe(2);
    const output=await new Response(open.stdout).text()+await new Response(open.stderr).text();
    expect(output).toContain(address+'/reviews');
    expect(output).not.toContain(local.bootstrapToken);
    expect(output).not.toContain('/bootstrap');
    const stream=await fetch(address+'/api/v1/events',{headers:{Authorization:'Bearer '+local.agentToken}});
    expect(stream.status).toBe(200);
    const stop=Bun.spawn([process.execPath,join(import.meta.dir,'index.ts'),'stop'],{env,stdout:'pipe',stderr:'pipe'});
    expect(await stop.exited).toBe(0);
    expect(await new Response(stop.stdout).text()).toContain('Stopped Preflight');
    expect(await child.exited).toBe(0);
    expect(await stream.text()).toContain('heartbeat');
    expect(await stopDaemon(home,port)).toBe(false);
    expect(existsSync(metadata)).toBe(false);
    expect(existsSync(join(home,'preflight.sqlite'))).toBe(true);
  } finally {
    if(child.exitCode===null) child.kill();
    await child.exited;
    rmSync(home,{recursive:true,force:true});
  }
},12000);

test('older and unrelated services get no stop request', async () => {
  const {health,stopDaemon} = await import('./daemon');
  const {credentials,tokenIdentity} = await import('@preflight/server');
  const home=mkdtempSync(join(tmpdir(),'preflight-stop-compat-'));
  const id=tokenIdentity(credentials(home).agentToken);
  let calls=0, unrelated=false;
  const server=Bun.serve({port:0,hostname:'127.0.0.1',fetch(req){
    if (new URL(req.url).pathname!=='/health') calls++;
    return unrelated ? new Response('Other product') : Response.json({ok:true,version:'0.1.0',tokenIdentity:id});
  }});
  try {
    await expect(health(home,server.port!)).rejects.toThrow('process manager');
    await expect(stopDaemon(home,server.port!)).rejects.toThrow('process manager');
    unrelated=true;
    await expect(stopDaemon(home,server.port!)).rejects.toThrow('unrecognized service');
    expect(calls).toBe(0);
  } finally {server.stop(true);rmSync(home,{recursive:true,force:true});}
});

test.skipIf(process.platform === 'win32' || !Bun.which('python3'))('desktop-owned daemon drains on normal or forced owner exit and standalone daemons survive', async () => {
  const { existsSync } = await import('node:fs');
  const { stopDaemon } = await import('./daemon');
  const home = mkdtempSync(join(tmpdir(), 'preflight-desktop-lifetime-'));
  const probe = Bun.serve({port:0, hostname:'127.0.0.1', fetch:() => new Response()});
  const port = probe.port!;
  probe.stop(true);
  const env = {...process.env, PREFLIGHT_HOME:home, PREFLIGHT_PORT:String(port)};
  const cli = join(import.meta.dir, 'index.ts');
  const metadata = join(home, `daemon-${port}.json`);
  const record = () => JSON.parse(readFileSync(metadata, 'utf8'));
  const owners: ReturnType<typeof launch>[] = [];

  // A fresh pipe per launch mirrors the native ChildStdin handle. Only the
  // simulated app holds its write end, including after the session helper exits.
  function launch() {
    return Bun.spawn(['python3', '-c', `
import os, subprocess, sys
reader, writer = os.pipe()
helper = subprocess.run([*sys.argv[1:], "desktop-session", "--lifetime-pipe"], stdin=reader, stdout=subprocess.PIPE)
os.close(reader)
if helper.returncode:
    sys.exit(helper.returncode)
print("ready", flush=True)
sys.stdin.readline()
`, process.execPath, cli], {env, stdin:'pipe', stdout:'pipe', stderr:'ignore'});
  }
  async function open() {
    const child = launch();
    owners.push(child);
    const reader = child.stdout.getReader();
    const ready = await reader.read();
    reader.releaseLock();
    expect(new TextDecoder().decode(ready.value).trim()).toBe('ready');
    return child;
  }

  try {
    const first = await open();
    const initial = record();
    expect(initial.desktopOwnerPid).toBe(first.pid);
    first.kill('SIGKILL');
    await first.exited;
    const second = await open();
    expect(record().desktopOwnerPid).toBe(second.pid);
    expect(record().instance).not.toBe(initial.instance);
    second.stdin.end();
    await second.exited;
    for (let attempt=0; attempt<100 && existsSync(metadata); attempt++) await Bun.sleep(30);
    expect(existsSync(metadata)).toBe(false);

    const standalone = Bun.spawn([process.execPath, cli, 'ls'], {env, stdout:'ignore', stderr:'ignore'});
    expect(await standalone.exited).toBe(0);
    const prior = record();
    const attached = await open();
    attached.kill('SIGKILL');
    await attached.exited;
    expect(record().instance).toBe(prior.instance);
    expect(await stopDaemon(home,port)).toBe(true);
  } finally {
    for (const owner of owners) {
      if (owner.exitCode === null && !owner.signalCode) owner.kill('SIGKILL');
      await owner.exited;
    }
    if (existsSync(metadata)) await stopDaemon(home,port);
    rmSync(home,{recursive:true,force:true});
  }
}, 20000);
