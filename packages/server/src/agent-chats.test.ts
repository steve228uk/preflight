import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './index';
import type { AgentChat } from './agent-contract';
import type { AgentRunInput } from './agent-runtimes';

async function fixture(runner:(input:AgentRunInput)=>Promise<void>) {
  const home = mkdtempSync(join(tmpdir(),'preflight-agent-test-'));
  const cwd = mkdtempSync(join(tmpdir(),'preflight-agent-repo-'));
  function git(...args:string[]) {
    const result = Bun.spawnSync(['git','-c','core.hooksPath=/dev/null',...args],{cwd,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
    if (result.exitCode !== 0) throw Error(result.stderr.toString());
    return result.stdout.toString();
  }
  git('init','-b','main');
  git('config','user.name','Fixture');
  git('config','user.email','fixture@example.test');
  const file = join(cwd,'note.txt');
  writeFileSync(file,'base\n');
  git('add','note.txt');
  git('commit','-m','Base');
  git('switch','-c','change');
  writeFileSync(file,'before\n');
  git('add','note.txt');
  git('commit','-m','Change');
  const instance = startServer({home,port:0,agentRunner:runner});
  const base = 'http://127.0.0.1:' + instance.port + '/api/v1';
  const review = await instance.core.addReview({cwd,baseRef:'main',scope:'working'});
  const reviewId = review.id, snapshotId = review.latestSnapshotId!;
  const http = (path:string, method='GET', data?:unknown, agent=false) => fetch(base+path,{
    method,headers:{...(agent ? {Authorization:'Bearer '+instance.tokens.agentToken} : {Cookie:'preflight_session='+instance.tokens.sessionToken}),
      ...(data !== undefined && {'Content-Type':'application/json'})},body:data === undefined ? undefined : JSON.stringify(data),
  });
  async function api<T=any>(path:string,method='GET',data?:unknown,agent=false):Promise<T> {
    const response = await http(path,method,data,agent);
    const result = await response.json();
    if (!response.ok) throw Error(`${response.status} ${JSON.stringify(result)}`);
    return result as T;
  }
  const connection = await api('/agents/connections','POST',{kind:'compatible',name:'Fixture',model:'fixture-model',baseUrl:'http://127.0.0.1:3900/v1',apiKey:'fake-fixture-key'});
  const create = (task='review',connectionId=connection.id) => api<AgentChat>('/agents/chats','POST',{reviewId,snapshotId,connectionId,task});
  const chatUrl = (chat:AgentChat) => '/agents/chats/'+chat.id;
  async function message(chat:AgentChat,text:string,id='turn') {
    const sent = await api<AgentChat>(chatUrl(chat)+'/messages','POST',{id,text});
    for (let attempt=0;attempt<200;attempt++) {
      const record = await api<AgentChat>(chatUrl(chat));
      if (record.status !== 'running') return record;
      await Bun.sleep(15);
    }
    throw Error('Agent did not finish: '+sent.status);
  }
  const confirm = (chat:AgentChat,id:string,approve=true) => api<AgentChat>(chatUrl(chat)+'/proposals/'+id,'POST',{approve});
  return {instance,reviewId,snapshotId,file,git,api,http,create,chatUrl,message,confirm,close:async()=>{
    await instance.drain();
    rmSync(home,{recursive:true,force:true});
    rmSync(cwd,{recursive:true,force:true});
  }};
}

test('owner confirms exact proposals once and private draft content never enters agent tools',async()=>{
  let read:string|undefined;
  const f = await fixture(async input => {
    read = JSON.stringify(await input.tools.get_review_context!.run({}));
    input.emit({type:'session',id:'fixture-session',model:'reported-model'});
    input.emit({type:'text',text:'Proposed a summary.'});
    await input.tools.propose_review_action!.run({kind:'summary',body:input.messages.at(-1)!.text.startsWith('Update') ? 'Updated summary' : 'Reviewed behavior'});
  });
  try {
    const settings = await f.api('/agents');
    expect(settings.connections[0]).toMatchObject({hasKey:true});
    expect(JSON.stringify(settings)).not.toContain('fake-fixture-key');
    expect((await f.http('/agents','GET',undefined,true)).status).toBe(403);
    f.instance.core.addComment(f.reviewId,{snapshotId:f.snapshotId,subject:'review',body:'my private draft'});
    const before = await f.create('summary');
    const chat = await f.message(before,'Draft a summary');
    expect(read).not.toContain('my private draft');
    expect(chat.messages[1]).toMatchObject({model:'reported-model',text:'Proposed a summary.'});
    expect(f.instance.core.getReview(f.reviewId).summary).toBe('');
    const proposal = chat.proposals[0]!;
    expect(proposal.status).toBe('pending');
    await Promise.all([f.confirm(chat,proposal.id),f.confirm(chat,proposal.id)]);
    const reviewPath = '/reviews/' + f.reviewId;
    expect(await f.api(reviewPath)).toMatchObject({summary:'Reviewed behavior',summaryAgent:{model:'reported-model'}});
    const followup = await f.message(chat,'Update it','second');
    await f.confirm(followup,followup.proposals.at(-1)!.id);
    expect(await f.api(reviewPath)).toMatchObject({summary:'Updated summary',summaryAgent:{model:'reported-model'}});
    await f.api(reviewPath+'/summary','PUT',{body:'Updated summary'});
    expect((await f.api(reviewPath)).summaryAgent).toBeUndefined();
    expect((await f.http(f.chatUrl(chat)+'/messages','POST',{id:'turn',text:'Different content'})).status).toBe(409);
  } finally { await f.close(); }
});

test('Claude Code handoff links activity and proposes idempotent private reactions',async()=>{
  const f = await fixture(async()=>{throw Error('Unexpected provider call');});
  try {
    const thread = f.instance.core.addComment(f.reviewId,{snapshotId:f.snapshotId,subject:'review',body:'Please verify the new behavior'});
    await f.instance.core.submitReview(f.reviewId,{snapshotId:f.snapshotId,verdict:'comment',commentIds:[thread.id]});
    const chat = await f.create('comment','__claude_code__');
    const claude = '/agents/claude/' + chat.id;
    expect((await f.http(claude,'POST',{action:'attach'})).status).toBe(403);
    const sessionId = crypto.randomUUID();
    await f.api('/agents/claude/activity','POST',{handoffId:chat.id,sessionId,event:'UserPromptSubmit',model:'claude-fixture'},true);
    expect(await f.api(claude,'POST',{action:'attach'},true)).toMatchObject({snapshotId:f.snapshotId});
    await f.api(claude,'POST',{action:'propose_review_action',arguments:{kind:'reaction',threadId:thread.id,emoji:'👍',active:true}},true);
    await f.api('/agents/claude/activity','POST',{sessionId,event:'Stop'},true);
    const linked = await f.api<AgentChat>(f.chatUrl(chat));
    expect(linked).toMatchObject({status:'completed',externalSessionId:sessionId,model:'claude-fixture'});
    expect(linked.activity?.some(tool => tool.name === 'propose_review_action' && tool.state === 'done')).toBe(true);
    expect(f.instance.core.getReview(f.reviewId).threads[0]!.reactions).toBeUndefined();
    await Promise.all([f.confirm(linked,linked.proposals[0]!.id),f.confirm(linked,linked.proposals[0]!.id)]);
    const saved = await f.api('/reviews/'+f.reviewId);
    expect(saved.threads[0].reactions).toHaveLength(1);
    expect(saved.threads[0].reactions[0]).toMatchObject({emoji:'👍',agent:{model:'claude-fixture'}});
  } finally {await f.close();}
});

test('patch preview preserves staging and validates in a disposable copy',async()=>{
  const patch = 'diff --git a/note.txt b/note.txt\n--- a/note.txt\n+++ b/note.txt\n@@ -1 +1 @@\n-before\n+after\n';
  const f = await fixture(async input=>{
    const proposal = await input.tools.propose_review_action!.run({kind:'patch',patch}) as {proposalId:string};
    await input.tools.propose_review_action!.run({kind:'command',argv:['cat','note.txt'],patchId:proposal.proposalId});
  });
  try {
    const chat = await f.message(await f.create('address'),'Propose a fix');
    expect(chat.status).toBe('completed');
    expect(chat.proposals).toHaveLength(2);
    expect(readFileSync(f.file,'utf8')).toBe('before\n');
    if (process.platform === 'darwin' && Bun.which('/usr/bin/sandbox-exec')) {
      const validated = await f.confirm(chat,chat.proposals[1]!.id);
      expect(validated.proposals[1]).toMatchObject({status:'approved',output:'Exit 0\nafter\n'});
      expect(readFileSync(f.file,'utf8')).toBe('before\n');
    }
    const applied = await f.confirm(chat,chat.proposals[0]!.id);
    expect(applied.proposals[0]!.status).toBe('approved');
    expect(readFileSync(f.file,'utf8')).toBe('after\n');
    expect(f.git('diff','--cached')).toBe('');
    expect(f.git('show','HEAD:note.txt')).toBe('before\n');
  } finally {await f.close();}
});

test('patch confirmation rejects a changed checkout',async()=>{
  const patch = 'diff --git a/note.txt b/note.txt\n--- a/note.txt\n+++ b/note.txt\n@@ -1 +1 @@\n-before\n+after\n';
  const f = await fixture(async input=>{await input.tools.propose_review_action!.run({kind:'patch',patch});});
  try {
    const chat = await f.message(await f.create('address'),'Propose a fix');
    writeFileSync(f.file,'another local change\n');
    const applied = await f.confirm(chat,chat.proposals[0]!.id);
    expect(applied.proposals[0]).toMatchObject({status:'failed',output:expect.stringContaining('checkout changed')});
    expect(readFileSync(f.file,'utf8')).toBe('another local change\n');
  } finally {await f.close();}
});

test('deleting the review revokes earlier chat links and tool access', async () => {
  const f = await fixture(async () => {});
  try {
    const chat = await f.create();
    expect((await f.http(f.chatUrl(chat))).status).toBe(200);
    expect((await f.http('/reviews/'+f.reviewId,'DELETE')).status).toBe(204);
    expect((await f.http(f.chatUrl(chat))).status).toBe(404);
    expect((await f.http(f.chatUrl(chat)+'/events')).status).toBe(404);
    expect((await f.http(f.chatUrl(chat)+'/messages','POST',{id:'after',text:'Review these changes'})).status).toBe(404);
    expect((await f.http('/agents/chats?reviewId='+f.reviewId+'&snapshotId='+f.snapshotId)).status).toBe(404);
  } finally { await f.close(); }
});
