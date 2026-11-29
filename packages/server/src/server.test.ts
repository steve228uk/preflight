import { test, expect } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, credentials } from './index';
test('local authentication bootstrap and strict browser boundary',async()=>{
 const home=mkdtempSync(join(tmpdir(),'preflight-http-'));const daemon=startServer({home,port:0});const base=`http://127.0.0.1:${daemon.port}`;
 try{
  expect((await fetch(base+'/api/v1/reviews')).status).toBe(401);
  const headers={Authorization:`Bearer ${daemon.tokens.agentToken}`};
  expect((await fetch(base+'/api/v1/reviews',{headers})).status).toBe(200);
  expect((await fetch(base+'/api/v1/reviews',{headers:{...headers,Origin:'https://example.com'}})).status).toBe(403);
  const response=await fetch(base+'/auth/bootstrap',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:daemon.tokens.bootstrapToken})});
  expect(response.status).toBe(200);expect(response.headers.get('set-cookie')).toContain('HttpOnly; SameSite=Strict');expect(await response.json()).toEqual({ok:true});expect(credentials(home)).toEqual(daemon.tokens);
 }finally{daemon.stop();rmSync(home,{recursive:true,force:true});}
});
import { PreflightCore } from '@preflight/core';
import { writeFileSync, mkdirSync } from 'node:fs';
test('agent routes hide drafts and reject forged human identity',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'preflight-http-review-')),repo=join(dir,'repo');mkdirSync(repo);const git=async(args:string[])=>{const child=Bun.spawn(['git','-C',repo,...args],{stdout:'ignore',stderr:'ignore'});if(await child.exited)throw Error('git failed');};
 const core=new PreflightCore({home:join(dir,'state')});let daemon:ReturnType<typeof startServer>|undefined;
 try{await git(['init','-b','main']);await git(['config','user.name','Tester']);await git(['config','user.email','test@example.com']);writeFileSync(join(repo,'file'),'base\n');await git(['add','.']);await git(['commit','-m','base']);await git(['checkout','-b','feature']);writeFileSync(join(repo,'file'),'change\n');await git(['commit','-am','change']);const review=await core.addReview({cwd:repo,baseRef:'main'}),snapshot=review.snapshot!;
 const draft=core.addComment(review.id,{snapshotId:snapshot.id,fileKey:snapshot.files[0]!.key,side:'new',line:1,body:'Private draft'});daemon=startServer({home:core.home,core,port:0});const url=`http://127.0.0.1:${daemon.port}/api/v1`,headers={Authorization:`Bearer ${daemon.tokens.agentToken}`,'Content-Type':'application/json'};
 const branchesUrl = `${url}/reviews/${review.id}/branches`;
 const owner = {Cookie:'preflight_session='+daemon.tokens.sessionToken};
 expect((await fetch(branchesUrl,{headers})).status).toBe(403);
 await git(['update-ref','refs/remotes/origin/main','main']);
 await git(['symbolic-ref','refs/remotes/origin/HEAD','refs/remotes/origin/main']);
 await git(['tag','release']);
 expect(await (await fetch(branchesUrl,{headers:owner})).json()).toEqual({branches:['feature','main','origin/main']});
 expect(core.getReview(review.id).latestSnapshotId).toBe(snapshot.id);
 expect((await (await fetch(`${url}/reviews/${review.id}`,{headers})).json() as any).threads).toEqual([]);
 const approval=await fetch(`${url}/reviews/${review.id}/submit`,{method:'POST',headers,body:JSON.stringify({snapshotId:snapshot.id,verdict:'approve',authorKind:'human'})});expect(approval.status).toBe(403);
 expect((await fetch(`${url}/reviews/${review.id}/policy`,{method:'PUT',headers,body:JSON.stringify({agentApprove:true,authorKind:'human'})})).status).toBe(403);
 const submission=await core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'request_changes',commentIds:[draft.id]});
 const feedback=await (await fetch(`${url}/reviews/${review.id}/feedback`,{headers})).json() as any;expect(feedback.threads[0].body).toBe('Private draft');expect(feedback.acknowledgments).toEqual([]);
 expect(await (await fetch(`${url}/reviews/${review.id}/export`,{headers})).text()).toContain('Private draft');
 expect((await fetch(`${url}/reviews/${review.id}/ack`,{method:'POST',headers,body:JSON.stringify({submissionIds:[submission.id]})})).status).toBe(200);
 }finally{daemon?.stop();core.close();rmSync(dir,{recursive:true,force:true});}
});

test('folder picker opens for the local browser, supports cancellation and serializes dialogs',async()=>{
  const home=mkdtempSync(join(tmpdir(),'preflight-picker-'));
  let complete: (path:string|null)=>void = () => {};
  let opened=0;
  const daemon=startServer({home,port:0,chooseFolder:()=>new Promise(resolve=>{opened++;complete=resolve;})});
  const endpoint=`http://127.0.0.1:${daemon.port}/api/v1/folder-picker`;
  const post=(headers:Record<string,string>)=>fetch(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'});
  const browser={Cookie:`preflight_session=${daemon.tokens.sessionToken}`};
  try {
    expect((await post({Authorization:`Bearer ${daemon.tokens.agentToken}`})).status).toBe(403);
    for(const path of ['/example/Local Repo',null]){
      const next=opened+1;
      const result=post(browser);
      for(let i=0;i<100&&opened<next;i++)await Bun.sleep(5);
      expect(opened).toBe(next);
      expect((await post(browser)).status).toBe(409);
      complete(path);
      expect(await (await result).json()).toEqual({path});
    }
  }finally{daemon.stop();rmSync(home,{recursive:true,force:true});}
});

test('the local owner registers a shared Git project without creating a review', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'preflight-projects-')));
  const home = join(dir, 'state');
  const repo = join(dir, 'example repo');
  const linked = join(dir, 'linked');
  const assets = {'/index.html': {body: '<main>Preflight</main>', type: 'text/html'}};
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture',
      '-c', 'user.email=fixture@example.test', ...args], {cwd: dir});
    if (result.exitCode) throw Error(result.stderr.toString());
  };
  let daemon = startServer({home, port: 0, assets, allowedHosts: ['remote.example']});
  try {
    git('init', '-q', '-b', 'main', repo);
    git('-C', repo, 'commit', '--allow-empty', '-qm', 'base');
    git('-C', repo, 'worktree', 'add', '-qb', 'linked', linked);
    const subdirectory = join(repo, 'src');
    mkdirSync(subdirectory);
    const base = () => `http://127.0.0.1:${daemon.port}`;
    const endpoint = () => base() + '/api/v1/projects';
    const browser = () => ({Cookie: `preflight_session=${daemon.tokens.sessionToken}`});
    const agent = {Authorization: `Bearer ${daemon.tokens.agentToken}`};
    const register = (path: string, headers = browser()) => fetch(endpoint(), {
      method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify({path}),
    });

    expect(await (await fetch(base() + '/projects/')).text()).toBe('<main>Preflight</main>');
    expect((await fetch(endpoint())).status).toBe(401);
    expect((await fetch(endpoint(), {headers: agent})).status).toBe(403);
    expect((await fetch(endpoint(), {headers: {...browser(), Host: 'remote.example'}})).status).toBe(403);
    expect(await (await fetch(endpoint(), {headers: browser()})).json()).toEqual([]);
    expect((await fetch(endpoint(), {method: 'POST', headers: {...agent, 'Content-Type': 'application/json'},
      body: JSON.stringify({path: repo})})).status).toBe(403);
    expect((await register('relative')).status).toBe(400);
    expect((await register(dir)).status).toBe(422);

    const added = await register(subdirectory);
    expect(added.status).toBe(201);
    const project = {id: join(repo, '.git'), name: 'example repo', repoPath: repo};
    expect(await added.json()).toEqual(project);
    expect(await (await register(linked)).json()).toEqual(project);
    expect(daemon.core.listReviews()).toEqual([]);

    daemon.stop();
    daemon = startServer({home, port: 0, assets});
    expect(await (await fetch(endpoint(), {headers: browser()})).json()).toEqual([project]);
    const review = await daemon.core.addReview({cwd: linked, baseRef: 'main'});
    expect(review.repoIdentity).toBe(project.id);
    expect(review.repoPath).toBe(linked);
  } finally {
    daemon.stop();
    rmSync(dir, {recursive: true, force: true});
  }
});
