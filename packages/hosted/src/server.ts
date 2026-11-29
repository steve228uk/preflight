import { projectCommentThread } from '../../core/src/comment-revisions';
import { version } from '../package.json';
import { findWebAsset, type WebAssets } from '../../server/src/assets';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HostedStore, HostedError, type Principal } from './store';
import { HostedAuth, type HostedSession } from './auth';
import { handleRemoteMcp } from './mcp';
import { personalReviewRequests } from './review-requests';
import { Forge, type PullRequestPlan } from './forge';
import {forgeStatus,linkPullRequest,capabilities,boundPullRequest} from './forge-status';
import {preparedComment,postComment,setForgeReaction,withReactionState} from './forge-actions';
const baseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:baseHeaders});
async function input(req:Request){if(!req.headers.get('content-type')?.startsWith('application/json'))throw new HostedError('Expected JSON',415);const reader=req.body?.getReader();let length=0;const chunks:Uint8Array[]=[];if(reader)for(;;){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>22*1024*1024){await reader.cancel();throw new HostedError('Payload exceeds 22 MiB',413);}chunks.push(part.value);}try{const value=JSON.parse(Buffer.concat(chunks).toString());if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}catch{throw new HostedError('Invalid JSON object');}}
function principal(session:HostedSession):Principal{return {ownerId:session.ownerId,authorKind:session.authorKind,authorName:session.name,producerId:session.producerId,sessionId:session.id};}
function normalized(review:any){return {...review,owner:review.ownerId,repoPath:review.repository.fullName,scope:review.snapshot?.scope||'committed',baseRef:review.snapshot?.base||'',threads:review.threads?.map((thread:any)=>({...thread,outdated:thread.snapshotId!==review.latestSnapshotId}))};}
function sign(value:any,secret:string){const payload=Buffer.from(JSON.stringify(value)).toString('base64url');return payload+'.'+createHmac('sha256',secret).update(payload).digest('base64url');}
function verify(token:string,secret:string){const [payload,signature]=String(token).split('.');const expected=createHmac('sha256',secret).update(payload||'').digest('base64url');if(!signature||signature.length!==expected.length||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))throw new HostedError('Invalid preview',403);const result=JSON.parse(Buffer.from(payload!,'base64url').toString());if(result.expires<Date.now())throw new HostedError('Preview expired',409);return result;}
export type HostedOptions={store:HostedStore;auth:HostedAuth;forge?:Forge;publicUrl:string;secret:string;port?:number;hostname?:string;providers?:string[];assets?:WebAssets};
export function startHostedServer(options:HostedOptions){const {store,auth}=options,forge=options.forge||new Forge(),publicOrigin=new URL(options.publicUrl).origin;
 return Bun.serve({port:options.port??4848,hostname:options.hostname||'0.0.0.0',idleTimeout:60,async fetch(req){try{const url=new URL(req.url);if(req.headers.get('host')!==new URL(publicOrigin).host)throw new HostedError('Invalid Host',403);const origin=req.headers.get('origin');if(origin&&origin!==publicOrigin)throw new HostedError('Invalid Origin',403);if(req.headers.get('sec-fetch-site')==='cross-site'&&req.method!=='GET')throw new HostedError('Cross-site request denied',403);
 const session=await auth.getSession(req);
 if(url.pathname==='/health')return json({ok:true,mode:'hosted',version});
 if(url.pathname==='/api/v1/context')return json({mode:'hosted',authenticated:!!session,user:session?{id:session.ownerId,name:session.name}:undefined,providers:options.providers||['github','bitbucket']});
 const route=url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
 if(route[0]==='auth'&&['github','bitbucket'].includes(route[1]!)){const provider=route[1] as 'github'|'bitbucket';if(route[2]==='start'){const result=await auth.begin(provider,url.searchParams.get('returnTo')||'/');return new Response(null,{status:302,headers:{Location:result.url,'Set-Cookie':result.cookie,...baseHeaders}});}if(route[2]==='callback'){const result=await auth.callback(provider,{code:url.searchParams.get('code')||'',state:url.searchParams.get('state')||''},req);const headers=new Headers({...baseHeaders,Location:result.returnTo});headers.append('Set-Cookie',result.cookie);headers.append('Set-Cookie',result.clearStateCookie);return new Response(null,{status:302,headers});}}
 if(url.pathname==='/auth/logout'&&req.method==='POST')return new Response(null,{status:204,headers:{'Set-Cookie':await auth.logout(req),...baseHeaders}});
 if(route[0]!=='api'&&url.pathname!=='/mcp'){const asset=options.assets&&['GET','HEAD'].includes(req.method)?findWebAsset(options.assets,url.pathname):undefined;return asset?new Response(asset.body,{headers:{...baseHeaders,'Content-Type':asset.type,'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"}}):json({error:'UI not built'},404);}
 if(!session)throw new HostedError('Sign in required',401);const actor=principal(session);if(session.authorKind==='agent')actor.sessionId=(req.headers.get('x-preflight-session')||session.id).slice(0,200);
 if(url.pathname==='/mcp'){if(session.authorKind!=='agent')throw new HostedError('Use a paired agent credential for remote MCP',403);return await handleRemoteMcp(req,session,store,forge);}
 if(url.pathname==='/api/v1/connections/review-requests'&&req.method==='GET'){
  if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Use a signed-in owner browser session',403);
  return json(await personalReviewRequests(forge,session));
 }
 if(route[2]==='repositories'&&req.method==='GET')return json([await forge.resolve(session,url.searchParams.get('fullName')||'')]);
 if(route[2]==='pair'&&req.method==='GET')return json(await auth.listPairs(session));
 if(route[2]==='pair'&&req.method==='POST'){if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Pairing requires the signed-in owner',403);return json(await auth.issuePair(session,await input(req)),201);}
 if(route[2]==='pair'&&route[3]&&req.method==='DELETE'){if(session.credentialId)throw new HostedError('Owner session required',403);await auth.revoke(session,route[3]);return json({revoked:true});}
 if(route[2]==='publications'&&route[3]&&req.method==='GET'){const metadata=await store.getPublicationMetadata(route[3]);await forge.repository(session,metadata.repository);return json(await store.getPublication(route[3]));}
 if(route[2]==='events'&&req.method==='GET'){
  let after=Number(url.searchParams.get('after')||req.headers.get('last-event-id')||0);if(!Number.isSafeInteger(after)||after<0)throw new HostedError('Invalid cursor');let timer:ReturnType<typeof setInterval>|undefined,active=false;
  const stream=new ReadableStream({start(controller){const tick=async()=>{if(active)return;active=true;try{const current=await auth.getSession(req);if(!current){clearInterval(timer);controller.close();return;}for(const event of await store.getEvents(principal(current),after)){after=Number(event.id);try{await forge.repository(current,event.repository,{fresh:event.type==='review.deleted'});controller.enqueue(new TextEncoder().encode(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify({id:event.id,type:event.type,reviewId:event.reviewId})}\n\n`));}catch{}}controller.enqueue(new TextEncoder().encode(': heartbeat\n\n'));}catch{clearInterval(timer);try{controller.close();}catch{}}finally{active=false;}};void tick();timer=setInterval(tick,1500);req.signal.addEventListener('abort',()=>clearInterval(timer),{once:true});},cancel(){clearInterval(timer);}});return new Response(stream,{headers:{...baseHeaders,'Content-Type':'text/event-stream'}});
 }
 if(route[2]==='reviews'&&route.length===4&&req.method==='DELETE'){
  if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Deletion requires the signed-in owner',403);
  const {operationId,expectedRevision}=await input(req);
  return json(await store.deleteReview(actor,route[3]!,{operationId,expectedRevision},repository=>forge.repository(session,repository,{fresh:true})));
 }
 if(route[2]==='reviews'&&route[4]==='comments'&&route.length===6&&['PATCH','DELETE'].includes(req.method)){
  if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Editing comments requires the signed-in owner',403);
  const header=await store.getReviewHeader(actor,route[3]!);
  await forge.repository(session,header.repository,{fresh:true});
  const {operationId,expectedRevision,replyId,body}=await input(req);
  if(req.method==='PATCH'&&typeof body!=='string')throw new HostedError('Expected comment body');
  return json(await store.reviseComment(actor,header.id,{operationId,expectedRevision,threadId:route[5]!,replyId,body:req.method==='DELETE'?null:body}));
 }
 const data=['POST','PUT','PATCH'].includes(req.method)?await input(req):{};
 if(route[2]==='reviews'&&!route[3]){
  if(req.method==='GET'){const result=[];for(const review of await store.listReviews(actor)){try{await forge.repository(session,review.repository);result.push(normalized(review));}catch{}}return json(result);}
  if(req.method==='POST'){if(!data.repository?.id)data.repository=await forge.resolve(session,data.repository?.fullName||'');await forge.repository(session,data.repository,{fresh:true});return json(normalized(await store.createReview(actor,data)),201);}
 }
 let reviewId=route[2]==='reviews'?route[3]:data.reviewId||url.searchParams.get('reviewId');
 if(!reviewId&&route[2]==='snapshots'){for(const item of await store.listReviews(actor)){const full=await store.getReview(actor,item.id);if(full.snapshots.some((s:any)=>s.id===route[3])){reviewId=item.id;break;}}}
 if(!reviewId)throw new HostedError('Review ID is required',400);
 const action=route[4];
 if(req.method==='GET'&&(route[2]==='snapshots'||(action==='snapshots'&&url.searchParams.get('metadata')==='1'))){
  const header=await store.getReviewHeader(actor,reviewId);
  await forge.repository(session,header.repository);
  return json(route[2]==='snapshots'?await store.getSnapshot(actor,reviewId,route[3]!):await store.listSnapshotMetadata(actor,reviewId));
 }
 const compact=req.method==='GET'&&(action==='check'||(!action&&url.searchParams.get('compact')==='1'));
 const review=await store.getReview(actor,reviewId,compact);await forge.repository(session,review.repository,{fresh:req.method!=='GET'});
 if(session.credentialId&&session.authorKind==='human'&&req.method!=='GET'&&!['ingest'].includes(route[4]||''))throw new HostedError('Producer credentials may upload snapshots but cannot act as the browser owner',403);
 if(route[2]==='threads'&&route[3]&&req.method==='POST'){const mutation={...data,threadId:route[3]};if(route[4]==='replies')return json(await store.reply(actor,reviewId,mutation));if(route[4]==='resolve')return json(await store.resolveThread(actor,reviewId,mutation));if(route[4]==='reactions')return json(await store.setReaction(actor,reviewId,mutation));}
 if(!action&&req.method==='GET')return json(normalized(review));
 if(action==='forge-link'&&req.method==='POST'){
  if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Linking requires the signed-in owner',403);
  const binding=await linkPullRequest(forge,session,review,data.url);
  return json(await store.linkForgeBinding(actor,reviewId,{operationId:data.operationId,binding}));
 }
 if(action==='forge-status'&&req.method==='GET'){
  if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Pull request status requires the signed-in owner',403);
  const binding=await store.getForgeBinding(actor,reviewId);
  return json(binding?await forgeStatus(forge,session,binding,review):{binding:null,pullRequest:null,checks:[],reviewers:[],gates:[],canMerge:null,capabilities:capabilities(session.provider)});
 }
 if(action==='forge-feedback'){
  if(session.authorKind!=='human'||session.credentialId)throw new HostedError('External feedback selection requires the signed-in owner',403);
  const binding=await store.getForgeBinding(actor,reviewId);if(!binding){if(req.method==='GET')return json({binding:null,comments:[],readOnly:true});throw new HostedError('Publish or link a pull request first',409);}
  await forge.repository(session,binding.repository,{fresh:true});
  if(route[5]==='preview'&&req.method==='POST'){
   const body=preparedComment(session,binding,data).body;
   return json({body,previewToken:sign({purpose:'forge-comment',ownerId:session.ownerId,reviewId,binding,body:data.body,preparedBody:body,commentId:data.commentId??null,operationId:data.operationId,expires:Date.now()+600000},options.secret)});
  }
  if(['reply','comment','reaction'].includes(route[5]||'')&&req.method==='POST'){
   const kind=route[5]!,payload={binding,...(kind==='reaction'?{commentId:data.commentId,content:data.content,active:data.active}:{body:data.body,...(kind==='reply'?{commentId:data.commentId}:{})})};
   if(kind==='reply'&&(typeof data.commentId!=='string'||!data.commentId))throw new HostedError('Select a comment to reply to');
   if(kind!=='reaction'){
    const preview=verify(data.previewToken,options.secret);
    if(preview.purpose!=='forge-comment'||preview.ownerId!==session.ownerId||preview.reviewId!==reviewId)throw new HostedError('Preview belongs to another review owner',403);
    const bindingKey=(value:any)=>JSON.stringify([value?.repository?.provider,value?.repository?.id,value?.repository?.fullName,value?.pullRequestId,value?.url]);
    if(bindingKey(preview.binding)!==bindingKey(binding))throw new HostedError('Linked pull request changed; preview your comment again',409);
    if(preview.body!==data.body||preview.operationId!==data.operationId||preview.commentId!==(kind==='reply'?data.commentId:null)||preview.preparedBody!==preparedComment(session,binding,data).body)throw new HostedError('Comment changed; preview it again before posting',409);
   }
   await boundPullRequest(forge,session,binding,review);
   const result=await store.runForgeOperation<unknown>(actor,reviewId,{operationId:data.operationId,kind,payload},()=>kind==='reaction'?setForgeReaction(forge,session,binding,data):postComment(forge,session,binding,{body:data.body,operationId:data.operationId,...(kind==='reply'?{commentId:data.commentId}:{})}));
   return json({ok:true,result});
  }
  const comments=await forge.comments(session,binding.repository,binding.pullRequestId);
  if(req.method==='GET'){const key=binding.repository.provider+':'+binding.repository.id+':'+binding.pullRequestId;const imported=new Set(review.notes.flatMap((note:any)=>note.externalSource?.key===key?note.externalSource.commentIds:[]));await withReactionState(forge,session,binding,comments);return json({binding,comments:comments.map(comment=>({...comment,imported:imported.has(comment.id)})),readOnly:false,capabilities:capabilities(session.provider)});}
  if(route[5]==='import'&&req.method==='POST')return json(await store.importForgeFeedback(actor,reviewId,{operationId:data.operationId,expectedRevision:data.expectedRevision,commentIds:data.commentIds},{binding,comments}));
 }

 if(action==='ingest'&&req.method==='POST'){if(!session.producerId)throw new HostedError('Pair a producer before uploading',403);return json(await store.ingest(actor,reviewId,data));}
 if(action==='snapshots'&&req.method==='GET')return json(review.snapshots);
 if(action==='publications'&&req.method==='GET')return json(await store.listPublications(actor,reviewId));
 if(action==='ack'&&req.method==='POST')return json(await store.ackFeedback(actor,reviewId,data));
 if(action==='snapshot'&&req.method==='GET')return json(review.snapshot);
 if(action==='policy'&&req.method==='GET')return json(review.policy);
 if(action==='policy'&&req.method==='PUT')return json(await store.setPolicy(actor,reviewId,{...data,policy:data.policy||Object.fromEntries(Object.entries(data).filter(([k])=>k.startsWith('agent')))}));
 if(action==='producer'&&req.method==='PUT')return json(await store.reassignProducer(actor,reviewId,data));
 if(action==='archive'&&req.method==='POST')return json(await store.archiveReview(actor,reviewId,data));
 if(action==='summary'&&['POST','PUT'].includes(req.method))return json(await store.setSummary(actor,reviewId,data));
 if(action==='notes'&&req.method==='POST')return json(await store.addNote(actor,reviewId,data));
 if(action==='submit'&&req.method==='POST')return json(await store.submitReview(actor,reviewId,data));
 if(action==='feedback'&&req.method==='GET')return json({reviewId,snapshotId:review.latestSnapshotId,threads:review.threads.map(projectCommentThread),submissions:review.submissions,summary:review.summary,notes:review.notes,acknowledgments:review.acknowledgments});
 if(action==='check'&&req.method==='GET'){const latest=review.submissions.at(-1);const status=review.status==='archived'?'archived':!latest?'pending':latest.snapshotId!==review.latestSnapshotId?'stale':latest.verdict!=='approve'?latest.verdict:review.snapshot?.scope!=='committed'?'working_approved':review.threads.some((t:any)=>!t.resolved)?'unresolved':'approved';return json({reviewId,snapshotId:review.latestSnapshotId,ok:status==='approved',status,reason:'Hosted status covers the saved snapshot; the local producer must check current Git content before pushing.'});}
 if(action==='publish'&&route[5]==='preview'&&req.method==='POST'){
  if(session.authorKind==='agent'&&!review.policy.agentPublish)throw new HostedError('Agent publication is disabled',403);if(data.expectedRevision!==review.revision)throw new HostedError('Review changed; refresh before previewing',409);
  const snapshot=review.snapshots.find((s:any)=>s.id===data.snapshotId);if(!snapshot||snapshot.scope!=='committed')throw new HostedError('Publish a committed snapshot',409);
  const plan:PullRequestPlan={repository:data.repository||review.repository,sourceRepository:review.repository,branch:review.branch,base:data.base,head:snapshot.head,mergeBase:snapshot.base,summary:String(data.summary||review.summary),title:data.title||review.title,pullRequestId:data.pullRequestId};await forge.validate(session,plan);
  const selected=Array.isArray(data.submissionIds)?data.submissionIds:[];if(selected.some((id:string)=>!review.submissions.some((s:any)=>s.id===id)))throw new HostedError('Unknown selected submission');const history={snapshotId:snapshot.id,submissionIds:selected,summary:String(data.summary||review.summary)};
  return json({previewToken:sign({ownerId:session.ownerId,reviewId,expires:Date.now()+600000,operationId:data.operationId,expectedRevision:review.revision,plan,history},options.secret),plan,history});
 }
 if(action==='publish'&&req.method==='POST'){
  const preview=verify(data.previewToken,options.secret);if(preview.ownerId!==session.ownerId||preview.reviewId!==reviewId)throw new HostedError('Preview belongs to another review owner',403);if(session.authorKind==='agent'&&!review.policy.agentPublish)throw new HostedError('Agent publication is disabled',403);await forge.validate(session,preview.plan);
  const publication=await store.publish({...actor,publicationRepository:preview.plan.repository},reviewId,{operationId:preview.operationId,expectedRevision:preview.expectedRevision,...preview.history,repository:preview.plan.repository});const publicationUrl=`${publicOrigin}/publications/${publication.id}`;
  await store.sql.unsafe('CREATE TABLE IF NOT EXISTS preflight_forge_receipts(owner_id text NOT NULL,operation_id text NOT NULL,data jsonb NOT NULL,PRIMARY KEY(owner_id,operation_id))');
  const result=await store.sql.begin(async(tx:any)=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${session.ownerId+':forge:'+preview.operationId},0))`;const old=await tx`SELECT data FROM preflight_forge_receipts WHERE owner_id=${session.ownerId} AND operation_id=${preview.operationId}`;if(old.length)return old[0].data;const forgeResult=await forge.publish(session,preview.plan,publicationUrl,preview.operationId);await tx`INSERT INTO preflight_forge_receipts(owner_id,operation_id,data) VALUES(${session.ownerId},${preview.operationId},${forgeResult}::jsonb)`;return forgeResult;});await store.setForgeBinding(actor,reviewId,{repository:preview.plan.repository,pullRequestId:result.id,url:result.url});return json({publication,publicationUrl,pullRequest:result});
 }
 if(action==='export'&&req.method==='GET')return new Response(`# ${review.title}\n\n${review.summary}\n\n${review.threads.map(projectCommentThread).map((t:any)=>`${t.authorName}: ${t.body}`).join('\n\n')}\n`,{headers:{...baseHeaders,'Content-Type':'text/markdown; charset=utf-8'}});
 throw new HostedError('Not found',404);
 }catch(error:any){return json({error:error.status?error.message:'Internal server error'},error.status||500);}}});
}
