import { expect, spyOn, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startServer } from '@preflight/server';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a local MCP client reads the patch, saves a walkthrough and discusses a finding', async () => {
  const root = await mkdtemp(join(tmpdir(), 'preflight-mcp-walkthrough-'));
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  const server = startServer({ home, port: 0 });
  const client = new Client({ name: 'walkthrough-test', version: '1' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).not.toBe(true);
    return JSON.parse((result.content as { text: string }[])[0]!.text);
  };

  try {
    await mkdir(repo);
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
    git('init', '-b', 'main');
    git('config', 'user.name', 'Reviewer');
    git('config', 'user.email', 'reviewer@example.invalid');
    await writeFile(join(repo, 'status.ts'), 'export const active = false;\n');
    git('add', 'status.ts');
    git('commit', '-m', 'base');
    git('switch', '-c', 'feature/status');
    await writeFile(join(repo, 'status.ts'), 'export const active = true;\n');

    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [join(import.meta.dir, 'index.ts'), 'mcp'],
      env: { PREFLIGHT_PORT: String(server.port), PREFLIGHT_HOME: home, PREFLIGHT_AGENT_NAME: 'Fixture agent' },
    }));
    const review = await call('add_review', { cwd: repo, baseRef: 'main', scope: 'working' });
    const reviewId = review.id;
    const { snapshot } = await call('get_review', { reviewId });
    const file = snapshot.files[0];
    expect(file.diff).toContain('+export const active = true;');
    const identity = { reviewId, snapshotId: snapshot.id };
    const summary = 'Status starts active. Check the initial state in status.ts.';
    await call('set_summary', { ...identity, body: summary });
    const stale = await client.callTool({ name: 'set_summary', arguments: { reviewId, snapshotId: 'older', body: 'Stale' } });
    expect(stale.isError).toBe(true);
    const thread = await call('add_comment', { ...identity, fileKey: file.key, side: 'new', line: 1, body: 'Which callers depend on starting inactive?' });
    await call('submit_review', { ...identity, commentIds: [thread.id], verdict: 'comment' });
    const first = await call('reply_to_thread', { threadId: thread.id, body: 'The initializer reads this flag.' });
    await call('reply_to_thread', { threadId: thread.id, parentReplyId: first.id, body: 'Check the first render.' });
    const feedback = await call('get_feedback', { reviewId });
    expect(feedback.summary).toBe(summary);
    expect(feedback.threads[0]).toMatchObject({ authorName: 'Fixture agent', fileKey: file.key, snapshotId: snapshot.id });
    expect(feedback.threads[0].replies[1].parentReplyId).toBe(first.id);
    expect(feedback.acknowledgments).toHaveLength(0);

    // The review UI may retry a timed-out write, including from another widget.
    const appCall = async (name:string, args:Record<string,unknown>) => {
      const result = await client.callTool({name,arguments:args});
      expect(result.isError).not.toBe(true);
      return result.structuredContent as any;
    };
    const reject = async (name:string, args:Record<string,unknown>) =>
      expect((await client.callTool({name, arguments:args})).isError).toBe(true);
    const scoped = {...identity,fileKey:file.key};
    const ownerDraft = server.core.addComment(reviewId,{...scoped,side:'new',line:1,body:'Only in the desk until submitted.'});
    const appTools = (await client.listTools()).tools.filter(tool =>
      ['list_line_discussions','post_line_comment','post_line_reply'].includes(tool.name));
    expect(appTools).toHaveLength(3);
    for (const tool of appTools) expect(tool._meta?.ui).toEqual({visibility:['app']});
    const initial = await appCall('list_line_discussions',scoped);
    expect(initial.threads.map((t:any)=>t.id)).toEqual([thread.id]);
    expect(JSON.stringify(initial)).not.toContain(ownerDraft.body);

    const comment = {...scoped,body:'Check the previous default.',side:'old',line:1,operationId:crypto.randomUUID()};
    const [posted,retried] = await Promise.all([appCall('post_line_comment',comment),appCall('post_line_comment',comment)]);
    expect(posted.thread).toEqual(retried.thread);
    expect(posted.thread).toMatchObject({...scoped,subject:'line',side:'old',line:1,body:comment.body,state:'submitted',authorKind:'agent',authorName:'Preflight app'});
    const persisted = server.core.getReview(reviewId);
    expect(persisted.submissions.filter(s=>s.commentIds.includes(posted.thread.id))).toHaveLength(1);
    expect(persisted.threads.find(t=>t.id===ownerDraft.id)?.state).toBe('draft');
    await reject('post_line_comment',{...comment,body:'Different',operationId:comment.operationId});
    await reject('post_line_comment',{...comment,line:999,operationId:crypto.randomUUID()});
    const reply = {...scoped,threadId:thread.id,parentReplyId:first.id,body:'Also check mount.',operationId:crypto.randomUUID()};
    const added = await appCall('post_line_reply',reply);
    expect(added.thread.replies.at(-1)).toMatchObject({parentReplyId:first.id,body:reply.body,authorName:'Preflight app'});
    expect((await appCall('post_line_reply',reply)).thread.replies).toEqual(added.thread.replies);
    await reject('post_line_reply',{...reply,fileKey:'other-file',operationId:crypto.randomUUID()});
    await reject('post_line_reply',{...reply,threadId:ownerDraft.id,operationId:crypto.randomUUID()});
    await reject('post_line_reply',{...reply,parentReplyId:'other-parent',operationId:crypto.randomUUID()});
    server.core.setPolicy(reviewId,{agentReply:false});
    expect(await appCall('list_line_discussions',scoped)).toMatchObject({canReply:false,canComment:false});
    await reject('post_line_reply',{...reply,operationId:crypto.randomUUID()});
    await reject('post_line_comment',{...comment,operationId:crypto.randomUUID()});
    server.core.setPolicy(reviewId,{agentReply:true});
    await writeFile(join(repo,'status.ts'), 'export const active = null;\n');
    await reject('post_line_comment',{...comment,operationId:crypto.randomUUID()});
    expect(await appCall('list_line_discussions',scoped)).toMatchObject({canComment:false,canReply:true});
    expect((await appCall('post_line_comment',comment)).thread.id).toBe(posted.thread.id);
    expect((await appCall('list_line_discussions',{...scoped,snapshotId:server.core.getSnapshot(reviewId).id})).threads).toEqual([]);

    const worktree = join(root, 'agent-checkout');
    git('worktree', 'add', '-b', 'feature/second', worktree, 'main');
    const linked = await call('add_review', {cwd:worktree, baseRef:'main'});
    const clone = join(root, 'other', 'repo');
    await mkdir(join(root, 'other'));
    git('clone', '--local', '--branch', 'main', repo, clone);
    const unrelated = await call('add_review', {cwd:clone, baseRef:'main'});
    const {reviews} = await call('show_inbox', {});
    const projectIds = new Map(reviews.map((row: {id:string; projectId:string}) => [row.id, row.projectId]));
    expect(reviews).toHaveLength(3);
    expect(reviews.every((row:{repository:string}) => row.repository === 'repo')).toBe(true);
    expect(projectIds.get(reviewId)).toMatch(/^[a-f0-9]{64}$/);
    expect(projectIds.get(linked.id)).toBe(projectIds.get(reviewId));
    expect(projectIds.get(unrelated.id)).not.toBe(projectIds.get(reviewId));
    expect(JSON.stringify(reviews)).not.toContain(root);
    expect((await call('show_review', {reviewId:linked.id})).repository).toBe('repo');
  } finally {
    await client.close();
    server.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test('Bitbucket MCP imports a pinned PR without a checkout and reviews the exact saved patch', async () => {
  const home = await mkdtemp(join(tmpdir(), 'preflight-bb-mcp-'));
  const url = 'https://bitbucket.org/studio/desk/pull-requests/12';
  const destinationCommit = 'b'.repeat(40);
  let sourceCommit = 'a'.repeat(40);
  const patch = 'diff --git a/name.ts b/name.ts\n--- a/name.ts\n+++ b/name.ts\n@@ -1 +1 @@\n-before\n+' + 'after '.repeat(1100) + '\n';
  const otherFiles = Array.from({length:12}, (_, n) => `diff --git a/file${n} b/file${n}\nnew file mode 100644\n--- /dev/null\n+++ b/file${n}\n@@ -0,0 +1 @@\n+one\n`);
  const providerCalls: string[] = [];
  const server = startServer({home, port:0, bitbucketFetch: async (address) => {
    const path = new URL(address).pathname;
    providerCalls.push(path);
    if (path === '/2.0/user') return Response.json({uuid:'owner', display_name:'Test owner'});
    if (path === '/2.0/repositories/studio/desk/pullrequests/12') {
      const repository = {full_name:'studio/desk'};
      return Response.json({
        id:12, title:'Change default name', state:'OPEN',
        source:{repository, branch:{name:'feature'}, commit:{hash:sourceCommit}},
        destination:{repository, branch:{name:'main'}, commit:{hash:destinationCommit}},
      });
    }
    if (path === '/2.0/repositories/studio/desk/pullrequests/12/diff') return new Response(patch + otherFiles.join(''));
    throw Error('Unexpected provider request');
  }});
  const client = new Client({name:'fixture-client', version:'1'});
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({name, arguments:args});
    const text = (result.content as {text:string}[])[0]!.text;
    if (result.isError) throw Error(text);
    return JSON.parse(text);
  };
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath, args:[join(import.meta.dir, 'index.ts'), 'mcp'],
      env:{PREFLIGHT_PORT:String(server.port), PREFLIGHT_HOME:home, PREFLIGHT_AGENT_NAME:'Claude fixture'},
    }));
    const {tools} = await client.listTools();
    const sidebar = tools.flatMap(tool => {
      const metadata = tool._meta?.['openai/ui'] as {entrypoints?: {type:string}[]} | undefined;
      return (metadata?.entrypoints ?? []).filter(entry => entry.type === 'global').map(() => tool);
    });
    expect(sidebar.map(tool => tool.name)).toEqual(['show_inbox']);
    const inbox = sidebar[0]!;
    expect(inbox.title).toBe('Preflight');
    expect(inbox.inputSchema.required ?? []).toEqual([]);
    const inboxUri = 'ui://preflight/inbox.html';
    expect(inbox._meta?.ui).toMatchObject({resourceUri:inboxUri});
    expect((await client.listResources()).resources).toContainEqual(expect.objectContaining({uri:inboxUri,mimeType:'text/html;profile=mcp-app'}));
    expect((await client.readResource({uri:inboxUri})).contents[0]).toMatchObject({
      uri:inboxUri,mimeType:'text/html;profile=mcp-app',text:expect.any(String),
      _meta:{'openai/ui':{preferredDisplayMode:'fullscreen',availableDisplayModes:expect.arrayContaining(['inline','fullscreen'])}},
    });
    expect(await call('show_inbox', {})).toEqual({reviews:[],nextOffset:null});
    expect(providerCalls).toEqual([]);
    const tool = tools.find(t => t.name === 'import_bitbucket_pr');
    expect(tool?._meta?.ui).toMatchObject({resourceUri:'ui://preflight/review.html'});
    expect(Object.keys(tool!.inputSchema.properties!)).toEqual(['url','sourceCommit','destinationCommit']);
    const resource = (await client.readResource({uri:'ui://preflight/review.html'})).contents[0]!;
    expect(resource.mimeType).toBe('text/html;profile=mcp-app');
    expect('text' in resource && resource.text).toContain('Review this');
    expect((await client.callTool({name:'import_bitbucket_pr', arguments:{url}})).isError).toBe(true);
    const connected = await fetch('http://127.0.0.1:' + server.port + '/api/v1/connections/bitbucket', {
      method:'PUT', headers:{Cookie:'preflight_session=' + server.tokens.sessionToken, 'Content-Type':'application/json'},
      body:JSON.stringify({email:'owner@example.test',token:'local-fixture-only'}),
    });
    expect(connected.ok).toBe(true);
    const imported = await client.callTool({name:'import_bitbucket_pr', arguments:{url, sourceCommit, destinationCommit}});
    expect(imported.isError).not.toBe(true);
    const card = imported.structuredContent as {reviewId:string; snapshotId:string};
    expect(card).toMatchObject({head:sourceCommit,base:destinationCommit,repository:'studio/desk',fileCount:13,firstFiles:['name.ts','file0','file1','file2','file3']});
    expect(JSON.stringify(imported)).not.toContain('local-fixture-only');
    const {reviewId,snapshotId} = card;
    const identity = {reviewId,snapshotId};
    const privateBody = 'Unsubmitted owner feedback from the inbox test';
    const ownerDraft = await fetch('http://127.0.0.1:' + server.port + '/api/v1/reviews/' + reviewId + '/comments', {
      method:'POST', headers:{Cookie:'preflight_session=' + server.tokens.sessionToken, 'Content-Type':'application/json'},
      body:JSON.stringify({snapshotId,subject:'review',body:privateBody}),
    });
    expect(ownerDraft.status).toBe(201);
    const readsBeforeInbox = providerCalls.length;
    const saved = await client.callTool({name:'show_inbox', arguments:{}});
    expect(saved.isError).not.toBe(true);
    expect(saved.structuredContent).toEqual({reviews:[{id:reviewId,title:'Change default name',repository:'studio/desk',projectId:expect.stringMatching(/^[a-f0-9]{64}$/),status:'needs_review'}],nextOffset:null});
    expect(JSON.parse((saved.content as {text:string}[])[0]!.text)).toEqual(saved.structuredContent);
    const wire = JSON.stringify(saved);
    for (const privateValue of [privateBody, home, 'local-fixture-only', 'owner@example.test', ...Object.values(server.tokens)]) {
      expect(wire.includes(privateValue)).toBe(false);
    }
    expect(providerCalls).toHaveLength(readsBeforeInbox);
    expect(await call('show_review',{reviewId})).toEqual(card);
    await call('set_review_focus', {reviewFocus:'testing'});
    expect(await call('show_review',{reviewId})).toMatchObject({reviewFocus:'testing',reviewInstruction:expect.stringContaining('tests')});
    const providerReads = providerCalls.length;
    const snapshotReads = spyOn(server.core, 'getSnapshot');
    const manifest = await call('get_snapshot',identity);
    expect(manifest.nextOffset).toBe(12);
    const finalPage = await call('get_snapshot',{...identity,offset:manifest.nextOffset});
    expect(finalPage.files.map((file:{path:string}) => file.path)).toEqual(['file11']);
    expect(finalPage.nextOffset).toBe(null);
    const fileKey = manifest.files[0].key;
    const first = await call('get_snapshot',{...identity,fileKey});
    expect(first.nextOffset).toBeGreaterThan(0);
    const last = await call('get_snapshot',{...identity,fileKey,offset:first.nextOffset});
    expect(first.diff + last.diff).toBe(patch);
    expect(last.nextOffset).toBe(null);
    const pageUrl = new URL('/api/v1/snapshots/' + snapshotId + '/page','http://127.0.0.1:' + server.port);
    pageUrl.search = new URLSearchParams({reviewId,fileKey}).toString();
    const headers = {Authorization:'Bearer ' + server.tokens.agentToken};
    const bounded = await fetch(pageUrl,{headers});
    expect(await bounded.json()).toEqual(first);
    pageUrl.searchParams.set('offset','-1');
    expect((await fetch(pageUrl,{headers})).status).toBe(400);
    expect(snapshotReads).toHaveBeenCalledTimes(1);
    snapshotReads.mockRestore();
    expect((await client.callTool({name:'get_snapshot',arguments:{reviewId:'other',snapshotId}})).isError).toBe(true);
    await call('set_summary',{...identity,body:'Changes the default name. Check the long value in name.ts.'});
    const thread = await call('add_comment',{...identity,fileKey,side:'new',line:1,body:'Is this long name accepted?'});
    await call('submit_review',{...identity,verdict:'comment',commentIds:[thread.id]});
    const reply = await call('reply_to_thread',{threadId:thread.id,body:'Follow up in validation.'});
    const feedback = await call('get_feedback',{reviewId});
    expect(feedback.summary).toContain('long value');
    expect(feedback.threads[0].replies[0]).toMatchObject({id:reply.id,authorName:'Claude fixture'});
    expect(await call('show_inbox', {})).toMatchObject({reviews:[{id:reviewId,status:'waiting_on_agent'}]});
    expect(providerCalls).toHaveLength(providerReads);
    sourceCommit = 'c'.repeat(40);
    expect((await client.callTool({name:'import_bitbucket_pr',arguments:{url,sourceCommit:'a'.repeat(40),destinationCommit}})).isError).toBe(true);
    const updated = await call('import_bitbucket_pr',{url,sourceCommit,destinationCommit});
    expect(updated.reviewId).toBe(reviewId);
    expect(updated.snapshotId).not.toBe(snapshotId);
    expect((await call('get_snapshot',identity)).head).toBe('a'.repeat(40));
    expect((await client.callTool({name:'set_summary',arguments:{...identity,body:'Stale'}})).isError).toBe(true);
  } finally {
    await client.close();
    server.stop();
    await rm(home,{recursive:true,force:true});
  }
});

test('settings persist on the device, affect review cards and expose only connection status', async () => {
  const home = await mkdtemp(join(tmpdir(), 'preflight-settings-mcp-'));
  const start = () => startServer({home, port:0, bitbucketFetch: async () => Response.json({uuid:'fixture', display_name:'Account'})});
  let daemon = start();
  let client = new Client({name:'settings-fixture', version:'1'});
  const connect = () => client.connect(new StdioClientTransport({
    command:process.execPath, args:[join(import.meta.dir, 'index.ts'), 'mcp'],
    env:{PREFLIGHT_PORT:String(daemon.port), PREFLIGHT_HOME:home},
  }));
  const settings = async () => {
    const result = await client.callTool({name:'show_settings', arguments:{}});
    expect(result.isError).not.toBe(true);
    for (const secret of [...Object.values(daemon.tokens), 'secret-fixture-token', 'owner@example.test']) expect(JSON.stringify(result)).not.toContain(secret);
    return result.structuredContent!;
  };
  try {
    await connect();
    const {tools} = await client.listTools();
    expect(tools.find(tool => tool.name === 'show_settings')?._meta?.ui).toMatchObject({resourceUri:'ui://preflight/settings.html'});
    expect(tools.find(tool => tool.name === 'open_connection_settings')?._meta?.ui).toMatchObject({visibility:['app']});
    const resource = (await client.readResource({uri:'ui://preflight/settings.html'})).contents[0]!;
    expect(resource.mimeType).toBe('text/html;profile=mcp-app');
    expect('text' in resource && resource.text).toContain('tools/call');
    expect(await settings()).toMatchObject({reviewFocus:'balanced', bitbucketConnected:false});
    const base = 'http://127.0.0.1:' + daemon.port + '/api/v1';
    expect((await fetch(base + '/review-preferences')).status).toBe(401);
    const ownerHeaders = {'Content-Type':'application/json', Cookie:'preflight_session=' + daemon.tokens.sessionToken};
    expect((await fetch(base + '/review-preferences', {method:'PUT', headers:ownerHeaders, body:JSON.stringify({reviewFocus:'unrecognized'})})).status).toBe(400);
    expect((await client.callTool({name:'set_review_focus', arguments:{reviewFocus:'arbitrary text'}})).isError).toBe(true);
    expect((await client.callTool({name:'set_review_focus', arguments:{reviewFocus:'testing'}})).structuredContent).toMatchObject({reviewFocus:'testing'});
    expect((await fetch(base + '/connections/bitbucket', {method:'PUT', headers:ownerHeaders, body:JSON.stringify({email:'owner@example.test', token:'secret-fixture-token'})})).ok).toBe(true);
    expect((await fetch(base + '/connections/bitbucket', {headers:{Authorization:'Bearer ' + daemon.tokens.agentToken}})).status).toBe(403);
    await client.close();
    daemon.stop();
    daemon = start();
    client = new Client({name:'settings-next-session', version:'1'});
    await connect();
    expect(await settings()).toMatchObject({reviewFocus:'testing', bitbucketConnected:true, reviewInstruction:expect.stringContaining('tests')});
  } finally {
    await client.close();
    daemon.stop();
    await rm(home,{recursive:true,force:true});
  }
});
