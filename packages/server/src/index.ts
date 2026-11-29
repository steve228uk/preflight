import { reviewFocusOptions } from "../../core/src/review-focus";
import { PreflightCore, projectCommentThread } from '@preflight/core';
import { LocalBitbucket, type BitbucketFetch } from './bitbucket-local';
import { parseBitbucketPullRequestUrl, readBitbucketPullRequest } from './bitbucket-pull-request';
import { chooseFolder } from './folder-picker';
import { createSnapshotPager } from './snapshot-pages';
import { readReviewCompletion } from './review-completion';
import { SyncSender } from './sync';
import { findWebAsset, type WebAssets } from './assets';
import { createAgentRoutes } from './agent-routes';
import type { runAgent } from './agent-runtimes';
import { randomBytes, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

import { version as VERSION } from '../package.json';
export { VERSION };
export const DEFAULT_PORT = 4848;
export const defaultHome = () => process.env.PREFLIGHT_HOME || join(homedir(), '.preflight');
export type Credentials = { agentToken: string; bootstrapToken: string; sessionToken: string };
const secret = () => randomBytes(32).toString('hex');
export function credentials(home = defaultHome()): Credentials {
  mkdirSync(home, {recursive:true, mode:0o700});
  const file = join(home, 'credentials.json');
  try { const data = JSON.parse(readFileSync(file,'utf8')); if (!['agentToken','bootstrapToken','sessionToken'].every(k => typeof data[k] === 'string' && data[k].length === 64)) throw new Error('Invalid credentials'); chmodSync(file,0o600); return data; }
  catch (error: any) { if (error.code !== 'ENOENT') throw error; }
  const data = {agentToken:secret(),bootstrapToken:secret(),sessionToken:secret()};
  try { writeFileSync(file,JSON.stringify(data),{flag:'wx',mode:0o600}); return data; } catch(error:any) { if(error.code==='EEXIST') return credentials(home); throw error; }
}
function equal(a: string, b: string) { const aa=Buffer.from(a),bb=Buffer.from(b); return aa.length===bb.length && timingSafeEqual(aa,bb); }
export const tokenIdentity = (token: string) => createHash('sha256').update(token).digest('hex').slice(0,16);
// This proof is valid only for stopping this process on its bound port.
export function daemonStopProof(ownerToken: string, instance: string, port: number) {
  return createHmac('sha256',ownerToken).update(`preflight-stop-v1:${port}:${instance}`).digest('hex');
}
export function desktopDaemonProof(ownerToken: string, port: number, challenge: string) {
  return createHmac('sha256', ownerToken).update(`preflight-desktop-v1:${port}:${challenge}`).digest('hex');
}
const headers = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' };
const json = (value: unknown,status=200) => Response.json(value,{status,headers});
async function body(req:Request):Promise<any> {
  if (!(req.headers.get('content-type')||'').startsWith('application/json')) throw Object.assign(new Error('Content-Type must be application/json'),{status:415});
  const reader=req.body?.getReader(); let size=0; const chunks:Uint8Array[]=[];
  if(reader) for(;;) { const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1024*1024){await reader.cancel();throw Object.assign(new Error('Request too large'),{status:413});}chunks.push(value); }
  try { const parsed=JSON.parse(Buffer.concat(chunks).toString()||'{}'); if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed; } catch{ throw Object.assign(new Error('Invalid JSON object'),{status:400}); }
}
function visible(value:any):any { if(Array.isArray(value))return value.filter(v=>v?.state!=='draft').map(visible);if(value?.state==='submitted'&&Array.isArray(value.replies))value=projectCommentThread(value);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>k!=='drafts').map(([k,v])=>[k,visible(v)]));return value; }
export type ServerOptions = {home?:string;port?:number;core?:PreflightCore;tokens?:Credentials;assets?:WebAssets;allowedHosts?:string[];chooseFolder?:typeof chooseFolder;bitbucketFetch?:BitbucketFetch;onShutdown?:()=>void;agentRunner?:typeof runAgent;mcpLaunch?:{command:string;args:string[]}};
export function startServer(options:ServerOptions={}) {
  const home=options.home||defaultHome(), tokens=options.tokens||credentials(home), core=options.core||new PreflightCore({home}), port=options.port??DEFAULT_PORT;
  const assetMap=options.assets||{};const sync=new SyncSender(core);
  const snapshotPage = createSnapshotPager(core);
  const agents = createAgentRoutes(core,options.agentRunner);
  const bitbucket=new LocalBitbucket(home,options.bitbucketFetch);
  async function importBitbucketReview(input: {url?: unknown; sourceCommit?: unknown; destinationCommit?: unknown}, reviewId?: string) {
    const target = parseBitbucketPullRequestUrl(typeof input.url === 'string' ? input.url : '');
    const {sourceCommit, destinationCommit} = input;
    const pinned = sourceCommit !== undefined || destinationCommit !== undefined;
    if (pinned && (typeof sourceCommit !== 'string' || typeof destinationCommit !== 'string' ||
        !/^[a-f0-9]{7,64}$/i.test(sourceCommit) || !/^[a-f0-9]{7,64}$/i.test(destinationCommit))) {
      throw Object.assign(new Error('Provide both commit references from the pull request preview.'), {status:400});
    }
    const version = core.bitbucketReviewVersion(target.url);
    if (reviewId && version?.reviewId !== reviewId) {
      throw Object.assign(new Error('This review is archived. Open the current review to refresh it.'), {status:409});
    }
    const detail = await readBitbucketPullRequest(bitbucket.client(), target.url);
    if (pinned && (detail.source.commit !== sourceCommit || detail.destination.commit !== destinationCommit)) {
      throw Object.assign(new Error('The pull request changed since you opened it. Refresh the preview and try again.'), {status:409});
    }
    return core.importBitbucketPullRequest(detail, version);
  }
  const shutdownInstance = options.onShutdown ? randomBytes(24).toString('hex') : undefined;
  const draining = new AbortController();
  let boundPort=port;
  let pickingFolder=false;
  const server=Bun.serve({hostname:'127.0.0.1',port,idleTimeout:60,async fetch(req,server) {
    const url=new URL(req.url), expected=`127.0.0.1:${boundPort}`, localhost=`localhost:${boundPort}`;
    const allowed=[expected,localhost,...(options.allowedHosts||[])];
    if(!allowed.includes(req.headers.get('host')||''))return json({error:'Invalid Host'},403);
    const origin=req.headers.get('origin');
    if(origin&&!allowed.flatMap(host=>['http://'+host,'https://'+host]).includes(origin))return json({error:'Invalid Origin'},403);
    const site=req.headers.get('sec-fetch-site');
    if(site==='cross-site')return json({error:'Cross-site request denied'},403);
    try {
      if(url.pathname==='/api/v1/context')return json({mode:'local',authenticated:/(?:^|;\s*)preflight_session=/.test(req.headers.get('cookie')||'')});
      if (url.pathname === '/health' && req.method === 'GET') {
        const challenge = req.headers.get('x-preflight-desktop-challenge');
        const desktopProof = challenge && /^[a-f0-9]{64}$/.test(challenge)
          ? desktopDaemonProof(tokens.bootstrapToken, boundPort, challenge) : undefined;
        return json({ok:true,version:VERSION,tokenIdentity:tokenIdentity(tokens.agentToken),shutdownInstance,desktopProof});
      }
      if (url.pathname === '/api/v1/daemon/stop' && req.method === 'POST' && options.onShutdown && shutdownInstance) {
        const proof = req.headers.get('x-preflight-stop') || '';
        if (!equal(proof,daemonStopProof(tokens.bootstrapToken,shutdownInstance,boundPort))) return json({error:'Local owner verification failed'},403);
        setTimeout(options.onShutdown,0);
        return json({stopping:true,instance:shutdownInstance},202);
      }
      if(url.pathname==='/auth/bootstrap'&&req.method==='POST') {
        const input=await body(req);if(typeof input.token!=='string'||!equal(input.token,tokens.bootstrapToken))return json({error:'Unauthorized'},401);
        return new Response(JSON.stringify({ok:true}),{headers:{...headers,'Content-Type':'application/json','Set-Cookie':`preflight_session=${tokens.sessionToken}; HttpOnly; SameSite=Strict; Path=/`}});
      }
      if(url.pathname==='/bootstrap'&&req.method==='GET')return new Response(`<!doctype html><meta name="referrer" content="no-referrer"><title>Opening Preflight</title><p>Opening Preflight…</p><script>const params=new URLSearchParams(location.hash.slice(1));const token=params.get('token'),review=params.get('review'),settings=params.get('page')==='connections';history.replaceState(null,'','/bootstrap');fetch('/auth/bootstrap',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})}).then(r=>{if(!r.ok)throw Error();location.replace(settings?'/settings#connections':review?'/reviews/'+encodeURIComponent(review):'/reviews')}).catch(()=>document.querySelector('p').textContent='Unable to sign in. Run preflight open again.')</script>`,{headers:{...headers,'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'"}});
      if(url.pathname!=='/api'&&!url.pathname.startsWith('/api/')) {
        const page = /^\/projects\/?$/.test(url.pathname) ? '/' : url.pathname;
        const asset=['GET','HEAD'].includes(req.method)?findWebAsset(assetMap,page):undefined;
        return asset?new Response(asset.body,{headers:{...headers,'Content-Type':asset.type,'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"}}):new Response('Preflight UI is not built. Run bun run build.',{status:404,headers});
      }
      const bearer=req.headers.get('authorization')?.replace(/^Bearer /,'')||'';
      const cookie=/(?:^|;\s*)preflight_session=([^;]+)/.exec(req.headers.get('cookie')||'')?.[1]||'';
      const role:'agent'|'human'|null=equal(bearer,tokens.agentToken)?'agent':equal(cookie,tokens.sessionToken)?'human':null;
      if(!role)return json({error:'Unauthorized'},401);
      const name = (req.headers.get('x-preflight-agent')||'CLI').trim().slice(0,100);
      const actor={sessionId:(req.headers.get('x-preflight-session')||'default').slice(0,200),authorKind:role,authorName:role==='human'?undefined:name.startsWith('Agent#') ? 'CLI' : name};
      const safe=(data:any)=>role==='agent'?visible(data):data;
      const p=url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if(p[0]!=='api'||p[1]!=='v1')return json({error:'Not found'},404);
      if (url.pathname === '/api/v1/integrations/mcp' && req.method === 'GET') {
        const host = req.headers.get('host');
        if (role !== 'human' || (host !== expected && host !== localhost))
          return json({error:'MCP setup requires the local workspace owner.'},403);
        return json(options.mcpLaunch ? {
          ...options.mcpLaunch, env:{PREFLIGHT_HOME:core.home,PREFLIGHT_PORT:String(server.port)}
        } : null);
      }
      if (p[2] === 'projects' && p.length === 3) {
        const host = req.headers.get('host');
        if (role !== 'human' || (host !== expected && host !== localhost)) {
          return json({error:'Projects are available to the local workspace owner.'},403);
        }
        if (req.method === 'GET') return json(core.listProjects());
        if (req.method === 'POST') return json(await core.registerProject((await body(req)).path),201);
      }
      if (p[2] === 'agents') {
        const host = req.headers.get('host');
        if (host !== expected && host !== localhost) return json({error:'Agent chat is available on this device.'},403);
        const input = ['POST','PUT'].includes(req.method) ? await body(req) : {};
        if (p[5] === 'events' || p[5] === 'test' || p[5] === 'proposals') server.timeout(req,0);
        return await agents.route(req,p.slice(3),url,input,role,AbortSignal.any([req.signal,draining.signal]));
      }
      if (url.pathname === '/api/v1/review-preferences' && ['GET','PUT'].includes(req.method)) {
        if (req.method === 'PUT') core.setReviewFocus((await body(req)).reviewFocus);
        const reviewFocus = core.reviewFocus();
        return json({reviewFocus, reviewInstruction:reviewFocusOptions[reviewFocus].instruction, bitbucketConnected:bitbucket.status().connected});
      }
      if(p[2]==='connections' && p[3]==='bitbucket') {
        if(p.length===5 && p[4]==='review' && req.method==='POST') {
          return json(safe(await importBitbucketReview(await body(req))));
        }
        if(role!=='human') return json({error:'Bitbucket connections require the local browser owner.'},403);
        if(p.length===4) {
          if(req.method==='GET') return json(bitbucket.status());
          if(req.method==='PUT') return json(await bitbucket.connect(await body(req)));
          if(req.method==='DELETE') return json(bitbucket.disconnect());
        }
        if(p.length===5 && req.method==='GET') {
          if(p[4]==='review-requests') return json(await bitbucket.reviewRequests());
          if(p[4]==='pull-request') return json(await readBitbucketPullRequest(bitbucket.client(),url.searchParams.get('url') || ''));
        }
        return json({error:'Not found'},404);
      }
      if(p[2]==='events'&&req.method==='GET') {
        let cursor=Number(url.searchParams.get('after')||req.headers.get('last-event-id')||0);if(!Number.isSafeInteger(cursor)||cursor<0)return json({error:'Invalid event cursor'},400);
        let timer:ReturnType<typeof setInterval>|undefined;
        const stream=new ReadableStream({start(controller){ const send=()=>{try{const events=core.getEvents(cursor);for(const event of events){cursor=event.id;controller.enqueue(new TextEncoder().encode(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify({id:event.id,type:event.type,reviewId:event.reviewId,createdAt:event.createdAt})}\n\n`));}controller.enqueue(new TextEncoder().encode(': heartbeat\n\n'));}catch{clearInterval(timer);try{controller.close();}catch{}}};send();timer=setInterval(send,1000);AbortSignal.any([req.signal,draining.signal]).addEventListener('abort',()=>{clearInterval(timer);try{controller.close();}catch{}},{once:true});},cancel(){clearInterval(timer);}});
        return new Response(stream,{headers:{...headers,'Content-Type':'text/event-stream','Connection':'keep-alive'}});
      }
      const input=['POST','PATCH','PUT'].includes(req.method)||(req.method==='DELETE'&&req.body&&p[4]==='comments')?await body(req):{};
      if(url.pathname==='/api/v1/folder-picker' && req.method==='POST') {
        if(role!=='human')return json({error:'Open the folder picker in the local app.'},403);
        if(pickingFolder)return json({error:'A folder picker is already open.'},409);
        pickingFolder=true;
        try {
          server.timeout(req,150);
          return json({path:await (options.chooseFolder ?? chooseFolder)(AbortSignal.any([req.signal,draining.signal]))});
        } finally { pickingFolder=false; }
      }
      // Authentication wins over client-supplied author fields.
      const authored={...input,...actor};
      if(p[2]==='reviews'&&p.length===3) {
        if(req.method==='GET')return json(safe(core.listReviews()));
        if(req.method==='POST')return json(safe(await core.addReview(input)),201);
      }
      if(p[2]==='snapshots' && p[3] && req.method==='GET') {
        if(p.length===5 && p[4]==='page') return json(snapshotPage(p[3], url.searchParams));
        if(p.length===4) return json(core.getSnapshot(p[3]));
      }
      if(p[2]==='reviews'&&p[3]) {
        const id=p[3], action=p[4];
        if ((!action && req.method === 'DELETE') ||
            (action === 'comments' && p.length === 6 && ['PATCH','DELETE'].includes(req.method))) {
          const host = req.headers.get('host');
          if (role !== 'human' || (host !== expected && host !== localhost))
            return json({error:'Only the local browser owner can change this review.'},403);
          if (!action) core.deleteReview(id);
          else if (req.method === 'PATCH') return json(core.changeComment(id,p[5]!,{body:input.body},input.replyId));
          else core.changeComment(id,p[5]!,{delete:true},input.replyId);
          return new Response(null,{status:204,headers});
        }
        if (action === 'branches' && p.length === 5 && req.method === 'GET') {
          const host = req.headers.get('host');
          if (role !== 'human' || (host !== expected && host !== localhost))
            return json({error:'Only the local browser owner can list comparison branches.'},403);
          return json({branches:await core.comparisonBranches(id)});
        }
        if(action==='branch-relationships' && p.length===5 && req.method==='GET') return json(await core.branchRelationships(id));
        if(action==='review-completion' && p.length===5 && req.method==='GET') {
          return json(readReviewCompletion(core,id,url.searchParams.get('snapshotId') ?? ''));
        }
        if(action==='sync'){if(role!=='human')return json({error:'Only the owner can configure hosted sync'},403);if(req.method==='GET')return json(sync.state(id));if(req.method==='PUT'){await sync.configure(id,input);return json(sync.state(id));}if(p[5]==='resolve'&&req.method==='POST'){await core.resolveSyncConflict(id,input);await sync.send(id);return json(sync.state(id));}if(p[5]==='retry'&&req.method==='POST'){await sync.send(id);return json(sync.state(id));}}
        if(!action&&req.method==='GET')return json(safe(agents.chats.annotateReview(core.getReview(id))));
        if(!action&&req.method==='PATCH')return json(safe(await core.updateReview(id,input)));
        if(action==='archive'&&req.method==='POST')return json(safe(await core.archiveReview(id)));
        if(action==='ack'&&req.method==='POST')return json(await core.ackFeedback(id,input,actor));
        if(action==='policy') {
          if(req.method==='GET')return json(core.getPolicy(id));
          if(req.method==='PUT'){if(role!=='human')return json({error:'Only the human owner can change agent permissions'},403);return json(core.setPolicy(id,input,actor));}
        }
        if((action==='capture'||action==='snapshots')&&req.method==='POST'){
          const current = core.getSnapshot(id);
          if(current.source?.kind === 'bitbucket') {
            const refreshed = await importBitbucketReview({url:current.source.url}, id);
            return json(refreshed.snapshot,201);
          }
          return json(await core.captureSnapshot(id),201);
        }
        if(action==='snapshot'&&req.method==='GET')return json(core.getSnapshot(id));
        if(action==='snapshots'&&req.method==='GET')return json(url.searchParams.get('metadata') === '1' ? core.listSnapshotMetadata(id) : core.listSnapshots(id));
        if(action==='line-discussions' && p.length===5) {
          if(req.method==='GET') return json(core.listLineDiscussions(id,{
            snapshotId:url.searchParams.get('snapshotId') || '',fileKey:url.searchParams.get('fileKey') || '',
          },actor));
          if(req.method==='POST') {
            if(input.kind!=='comment' && input.kind!=='reply') return json({error:'Invalid discussion operation'},400);
            const scope={snapshotId:input.snapshotId,fileKey:input.fileKey,operationId:input.operationId,body:input.body};
            const post=input.kind==='comment' ? {...scope,kind:'comment' as const,side:input.side,line:input.line} :
              {...scope,kind:'reply' as const,threadId:input.threadId,parentReplyId:input.parentReplyId};
            return json(await core.postLineDiscussion(id,post,actor),201);
          }
        }
        if(action==='comments'&&req.method==='POST')return json(await core.addComment(id,authored),201);
        if((action==='submit'||action==='submissions')&&req.method==='POST')return json(await core.submitReview(id,authored),201);
        if(action==='summary'&&['POST','PUT'].includes(req.method))return json(await core.setSummary(id,authored));
        if(action==='notes'&&req.method==='POST')return json(await core.addNote(id,authored),201);
        if(['request','request-review'].includes(action)&&req.method==='POST'){const result=await core.requestReview(id);void sync.send(id);return json(result);}
        if(action==='feedback'&&req.method==='GET')return json(safe(await core.getFeedback(id)));
        if(action==='check'&&req.method==='GET')return json(await core.checkReview(id));
        if(action==='export'&&req.method==='GET')return new Response(await core.exportReview(id),{headers:{...headers,'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':`attachment; filename="preflight-${id}.md"`}});
      }
      if(p[2]==='threads'&&p[3]) {
        if(p[4]==='reactions'&&req.method==='POST')return json(safe(await core.setReaction(p[3],authored)));
        if(p[4]==='replies'&&req.method==='POST')return json(await core.reply(p[3],authored),201);
        if((p[4]==='resolve'&&req.method==='POST')||(!p[4]&&req.method==='PATCH'))return json(safe(await core.resolveThread(p[3],authored)));
      }
      return json({error:'Not found'},404);
    }catch(error:any){const status=Number.isInteger(error.status)?error.status:500;return json({error:status===500?'Internal server error':error.message},status);}
  }});
  boundPort=server.port!;
  return {
    server,core,tokens,port:boundPort,shutdownInstance,
    stop(){sync.stop();draining.abort();server.stop(true);void agents.chats.drain().finally(()=>{if(!options.core)core.close();});},
    async drain(){
      sync.stop();
      draining.abort();
      await agents.chats.drain();
      await server.stop(false);
      if (!options.core) core.close();
    },
  };
}
