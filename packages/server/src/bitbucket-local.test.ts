import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LocalBitbucket, type BitbucketFetch } from './bitbucket-local';
import { startServer } from './index';

const testEmail = 'reviewer@example.test', testToken = 'fixture-scoped-token';
const user = {uuid: '{test-reviewer}', display_name: 'Demo Reviewer'};

test('owner can connect, browse pending Bitbucket PRs and disconnect with no hosted service', async () => {
  const home = mkdtempSync(join(tmpdir(), 'preflight-bb-api-'));
  let allow = true;
  const calls: string[] = [];
  const provider: BitbucketFetch = async (address, options) => {
    calls.push(address);
    const url = new URL(address);
    expect(url.origin).toBe('https://api.bitbucket.org');
    expect(options.method).toBe('GET');
    expect(options.redirect).toBe('manual');
    expect(new Headers(options.headers).get('authorization')).toBe('Basic ' + Buffer.from(testEmail + ':' + testToken).toString('base64'));
    if (url.pathname === '/2.0/user') return allow ? Response.json(user) : new Response(testToken, {status: 401});
    if (url.pathname === '/2.0/user/workspaces') return Response.json({values: [{workspace:{slug:'studio'}}]});
    if (url.pathname.includes('/permissions/repositories')) return Response.json({values: [{repository:{full_name:'studio/desk'}}]});
    if (url.pathname.endsWith('/pullrequests')) return Response.json({values:[
      {id:12,title:'Review this change',reviewers:[user],participants:[]},
      {id:13,title:'Reviewed change',reviewers:[user],participants:[{user,approved:true}]},
    ]});
    if (url.pathname.endsWith('/pullrequests/12')) return Response.json({
      id:12,title:'Review this change',
      source:{branch:{name:'feature'},commit:{hash:'a'.repeat(40)},repository:{full_name:'fork/desk'}},
      destination:{branch:{name:'main'},commit:{hash:'b'.repeat(40)},repository:{full_name:'studio/desk'}},
    });
    if (url.pathname.endsWith('/pullrequests/12/diff')) return new Response('diff --git a/app.ts b/app.ts\n@@ -1 +1 @@\n-old\n+added line\n');
    throw new Error('Unexpected fixture request');
  };
  const daemon = startServer({home, port:0, bitbucketFetch:provider});
  const url = 'http://127.0.0.1:' + daemon.port + '/api/v1/connections/bitbucket';
  const ownerHeaders = {Cookie:'preflight_session=' + daemon.tokens.sessionToken,'Content-Type':'application/json'};
  const agentHeaders = {Authorization:'Bearer ' + daemon.tokens.agentToken,'Content-Type':'application/json'};
  const payload = JSON.stringify({email:testEmail,token:testToken});
  try {
    for (const [method, path] of [['GET',''], ['PUT',''], ['DELETE',''], ['GET','/review-requests'], ['GET','/pull-request?url=test']] as const) {
      const result = await fetch(url+path, {method, headers:agentHeaders, body:method === 'PUT' ? payload : undefined});
      expect(result.status).toBe(403);
    }
    expect(calls.length).toBe(0);
    expect(await (await fetch(url, {headers:ownerHeaders})).json()).toEqual({connected:false});
    expect(await (await fetch(url,{method:'PUT',headers:ownerHeaders,body:payload})).json()).toEqual({connected:true,displayName:user.display_name});
    expect(statSync(join(home,'bitbucket-credentials.json')).mode & 0o777).toBe(0o600);
    expect(new LocalBitbucket(home,provider).status()).toEqual({connected:true,displayName:user.display_name});
    const pending = await fetch(url+'/review-requests',{headers:ownerHeaders});
    expect(await pending.json()).toEqual({requests:[{repository:'studio/desk',number:12,title:'Review this change',url:'https://bitbucket.org/studio/desk/pull-requests/12'}],partial:false});
    const target = 'https://bitbucket.org/studio/desk/pull-requests/12';
    const detail = await fetch(url+'/pull-request?url='+encodeURIComponent(target),{headers:ownerHeaders});
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({url:target,number:12,title:'Review this change',diff:expect.stringContaining('+added line')});
    const save = (headers: HeadersInit, data: object) => fetch(url+'/review', {method:'POST', headers, body:JSON.stringify(data)});
    const callsBefore = calls.length;
    expect((await save({'Content-Type':'application/json'}, {url:target})).status).toBe(401);
    expect((await save(agentHeaders,{url:target,sourceCommit:'a'.repeat(40)})).status).toBe(400);
    expect(calls.length).toBe(callsBefore);
    const saved = await (await save(ownerHeaders,{url:target})).json();
    const reviewPath = 'http://127.0.0.1:'+daemon.port+'/api/v1/reviews/'+saved.id;
    expect((await fetch(reviewPath+'/branches',{headers:ownerHeaders})).status).toBe(409);
    const history = await (await fetch(reviewPath+'/snapshots',{headers:ownerHeaders})).json();
    expect(history).toEqual([saved.snapshot]);
    const metadata = await (await fetch(reviewPath+'/snapshots?metadata=1',{headers:ownerHeaders})).json();
    const files = saved.snapshot.files.map(({key,path}: {key:string;path:string}) => ({key,path}));
    expect(metadata).toEqual([{...saved.snapshot, files}]);
    const draft = await fetch(reviewPath+'/comments',{method:'POST',headers:ownerHeaders,body:JSON.stringify({
      snapshotId:saved.snapshot.id,subject:'review',body:'Private owner draft',
    })});
    expect(draft.status).toBe(201);
    const draftThread = await draft.json();
    const draftPath = reviewPath+'/comments/'+draftThread.id;
    const change = (headers:HeadersInit,body:string) => fetch(draftPath,{method:'PATCH',headers,body:JSON.stringify({body})});
    expect((await change(agentHeaders,'forged')).status).toBe(403);
    expect((await change(ownerHeaders,' ')).status).toBe(400);
    expect(await (await change(ownerHeaders,'Revised')).json()).toEqual({...draftThread,body:'Revised'});
    expect((await fetch(draftPath,{method:'DELETE',headers:agentHeaders})).status).toBe(403);
    expect((await fetch(draftPath,{method:'DELETE',headers:ownerHeaders})).status).toBe(204);
    expect((await change(ownerHeaders,'gone')).status).toBe(404);
    const reopened = await save(agentHeaders,{url:target.replace('studio','STUDIO'),sourceCommit:'a'.repeat(40),destinationCommit:'b'.repeat(40)});
    expect(reopened.status).toBe(200);
    expect(await reopened.json()).toMatchObject({id:saved.id,repoPath:'',snapshot:{id:saved.snapshot.id},threads:[]});
    expect((await fetch(reviewPath+'/capture',{method:'POST',headers:ownerHeaders,body:'{}'})).status).toBe(201);
    expect((await fetch(reviewPath+'/sync',{method:'PUT',headers:ownerHeaders,body:'{"enabled":true}'})).status).toBe(409);
    const submitted = await (await fetch(reviewPath+'/comments',{method:'POST',headers:ownerHeaders,
      body:JSON.stringify({snapshotId:saved.snapshot.id,subject:'review',body:'Submitted original'})})).json();
    expect((await fetch(reviewPath+'/submit',{method:'POST',headers:ownerHeaders,
      body:JSON.stringify({snapshotId:saved.snapshot.id,verdict:'comment',commentIds:[submitted.id]})})).status).toBe(201);
    const commentPath = reviewPath+'/comments/'+submitted.id;
    expect((await fetch(commentPath,{method:'PATCH',headers:ownerHeaders,body:JSON.stringify({body:'Edited finding'})})).status).toBe(200);
    const replyPath = 'http://127.0.0.1:'+daemon.port+'/api/v1/threads/'+submitted.id+'/replies';
    const reply = await (await fetch(replyPath,{method:'POST',headers:ownerHeaders,body:JSON.stringify({body:'Reply original'})})).json();
    expect((await fetch(commentPath,{method:'DELETE',headers:ownerHeaders,body:JSON.stringify({replyId:reply.id})})).status).toBe(204);
    const ownerDetail = await (await fetch(reviewPath,{headers:ownerHeaders})).json();
    expect(ownerDetail.threads[0]).toMatchObject({body:'Submitted original',replies:[{id:reply.id,body:'Reply original'}]});
    expect(ownerDetail.threads[0].revisions).toHaveLength(1);
    expect(ownerDetail.threads[0].replies[0].revisions).toHaveLength(1);
    for (const path of [reviewPath,reviewPath+'/feedback',reviewPath+'/export',reviewPath+'/review-completion?snapshotId='+saved.snapshot.id]) {
      const response = await fetch(path,{headers:agentHeaders});
      expect(response.status).toBe(200);
      const content = await response.text();
      expect(content).toContain('Edited finding');
      expect(content).not.toContain('Submitted original');
      expect(content).not.toContain('Reply original');
    }
    const snapshotPath = 'http://127.0.0.1:'+daemon.port+'/api/v1/snapshots/'+saved.snapshot.id;
    const pagePath = snapshotPath+'/page?reviewId='+saved.id;
    expect((await fetch(pagePath,{headers:agentHeaders})).status).toBe(200);
    expect((await fetch(reviewPath,{method:'DELETE',headers:agentHeaders})).status).toBe(403);
    const beforeDelete = calls.length;
    expect((await fetch(reviewPath,{method:'DELETE',headers:ownerHeaders})).status).toBe(204);
    expect((await fetch(reviewPath,{method:'DELETE',headers:ownerHeaders})).status).toBe(204);
    for (const path of [reviewPath,snapshotPath,pagePath]) expect((await fetch(path,{headers:ownerHeaders})).status).toBe(404);
    expect(calls).toHaveLength(beforeDelete);
    expect((await (await save(ownerHeaders,{url:target})).json()).id).not.toBe(saved.id);
    allow = false;
    const rejected = await fetch(url,{method:'PUT',headers:ownerHeaders,body:payload});
    expect(rejected.status).toBe(401);
    expect(await rejected.text()).not.toContain(testToken);
    expect((await fetch(url,{headers:ownerHeaders})).headers.get('cache-control')).toBe('no-store');
    expect(await (await fetch(url,{headers:ownerHeaders})).json()).toEqual({connected:true,displayName:user.display_name});
    expect(await (await fetch(url,{method:'DELETE',headers:ownerHeaders})).json()).toEqual({connected:false});
    expect(readdirSync(home)).not.toContain('bitbucket-credentials.json');
    expect((await fetch(url+'/review-requests',{headers:ownerHeaders})).status).toBe(409);
  } finally { daemon.stop(); rmSync(home,{force:true,recursive:true}); }
});

test('Bitbucket reads bound bytes and only forward credentials on same-API redirects', async () => {
  const home = mkdtempSync(join(tmpdir(), 'preflight-bb-read-'));
  const calls: string[] = [];
  const connection = new LocalBitbucket(home, async (address) => {
    calls.push(address);
    switch (new URL(address).pathname) {
      case '/2.0/user': return Response.json(user);
      case '/2.0/redirect': return Response.redirect('https://api.bitbucket.org/2.0/content');
      case '/2.0/invalid': return Response.redirect('https://other.example.invalid/capture');
      default: return new Response('diff text');
    }
  });
  try {
    await connection.connect({email:testEmail,token:testToken});
    expect(await connection.client().text('/redirect')).toBe('diff text');
    await expect(connection.client().text('/content', 4)).rejects.toMatchObject({status:413});
    await expect(connection.client().text('/invalid')).rejects.toMatchObject({status:502});
    await expect(connection.client().text('https://other.example.invalid/private')).rejects.toMatchObject({status:502});
    expect(calls.every(call => call.startsWith('https://api.bitbucket.org/2.0/'))).toBe(true);
  } finally { rmSync(home,{force:true,recursive:true}); }
});

test('token-only connections retain bearer authentication across a daemon restart', async () => {
  const home = mkdtempSync(join(tmpdir(), 'preflight-bb-token-'));
  let status = 200;
  const authorizations: (string | null)[] = [];
  const provider: BitbucketFetch = async (_url, options) => {
    authorizations.push(new Headers(options.headers).get('authorization'));
    return status === 200 ? Response.json(user) : new Response(testToken, {status});
  };
  try {
    const connection = new LocalBitbucket(home, provider);
    for (const email of [null, '', 'wrong']) {
      await expect(connection.connect({email,token:testToken})).rejects.toMatchObject({status:400});
    }
    expect(authorizations).toHaveLength(0);
    expect(await connection.connect({token:testToken})).toEqual({connected:true,displayName:user.display_name});
    expect(await new LocalBitbucket(home,provider).client().json('/user')).toEqual(user);
    expect(authorizations).toEqual(Array(2).fill('Bearer ' + testToken));
    status = 401;
    await expect(connection.connect({token:testToken})).rejects.toMatchObject({status:401,message:expect.stringContaining('active, scoped Bitbucket API token')});
    status = 403;
    await expect(connection.connect({token:testToken})).rejects.toMatchObject({status:403,message:expect.stringContaining('read:user:bitbucket')});
  } finally { rmSync(home,{force:true,recursive:true}); }
});
