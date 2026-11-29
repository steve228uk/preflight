import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PreflightCore } from '../../core/src/index';
import { HostedStore, type Principal, type IngestInput, type Repository } from './store';
const databaseUrl=process.env.PREFLIGHT_TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('Hosted PostgreSQL domain',()=>{
 let store:HostedStore;
 beforeAll(async()=>{store=new HostedStore({databaseUrl:databaseUrl!});await store.migrate();});
 afterAll(async()=>{await store?.close();});
 const operation=()=>randomUUID();
 async function fixture(){const owner:Principal={ownerId:randomUUID(),producerId:'machine-1',authorName:'Owner'};const repository:Repository={provider:'github',id:randomUUID(),fullName:'owner/repo'};const review=await store.createReview(owner,{repository,branch:'feature',producerId:'machine-1'});return {owner,repository,review};}
 function ingest(reviewId:string,revision=0):IngestInput {return {operationId:operation(),expectedRevision:revision,producerGeneration:1,snapshot:{id:'snapshot-1',reviewId:'local-review',hash:'snapshot-hash',scope:'committed',head:'abc',base:'def',createdAt:'2026-11-17T10:00:00.000Z',files:[{key:'file-key',path:'src/test.ts',oldPath:null,status:'M',diff:'@@ -1 +1 @@\n-before\n+after\n',binary:false,lines:[{side:'old',line:1,text:'before',type:'delete'},{side:'new',line:1,text:'after',type:'add'}]}]},history:{summary:'Review summary',notes:[],threads:[{id:'thread-1',reviewId,snapshotId:'snapshot-1',fileKey:'file-key',side:'new',line:1,endLine:1,body:'Check this',authorKind:'human',authorName:'Owner',createdAt:'2026-11-17T10:00:00.000Z',state:'submitted',resolved:false,replies:[]}],submissions:[{id:'submission-1',reviewId,snapshotId:'snapshot-1',verdict:'comment',commentIds:['thread-1'],createdAt:'2026-11-17T10:00:00.000Z',authorKind:'human',authorName:'Owner'}]}};}
 test('owner isolation and stable repository/branch binding',async()=>{const {owner,repository,review}=await fixture();expect((await store.createReview({...owner,producerId:'other'},{repository,branch:'feature',producerId:'other'})).id).toBe(review.id);await expect(store.getReview({ownerId:'other'},review.id)).rejects.toThrow('not found');expect(await store.listReviews({ownerId:'other'})).toHaveLength(0);});
 test('compact detail and metadata preserve ordered history and exact snapshot access',async()=>{
   const {owner,review}=await fixture();
   const input=ingest(review.id);
   input.snapshots=[{...input.snapshot,id:'previous',hash:'old',createdAt:'2026-11-16T10:00:00.000Z',files:[]}];
   await store.ingest(owner,review.id,input);
   const full=await store.getReview(owner,review.id);
   const compact=await store.getReview(owner,review.id,true);
   expect(compact.snapshots).toBeUndefined();
   expect(compact.snapshot).toEqual(full.snapshot);
   expect(await store.listSnapshotMetadata(owner,review.id)).toEqual(full.snapshots.map((s:any)=>({...s,files:s.files.map(({key,path}:any)=>({key,path}))})));
   expect(await store.getSnapshot(owner,review.id,'previous')).toEqual(full.snapshots[0]);
   await expect(store.getSnapshot({ownerId:'other'},review.id,'previous')).rejects.toThrow('not found');
   await expect(store.listSnapshotMetadata({ownerId:'other'},review.id)).rejects.toThrow('not found');
 });
 test('deletion isolates the workspace, preserves publications and releases the review identity',async()=>{
   const {owner,review,repository}=await fixture();
   const human={ownerId:owner.ownerId};
   const initial=ingest(review.id);
   await store.ingest(owner,review.id,initial);
   const publication=await store.publish(human,review.id,{operationId:operation(),expectedRevision:1,snapshotId:initial.snapshot.id,submissionIds:['submission-1'],summary:'Approved scope',repository});
   const deletion={operationId:operation(),expectedRevision:2};
   const allowed=async()=>{};
   await expect(store.deleteReview(owner,review.id,deletion,allowed)).rejects.toThrow('signed-in owner');
   await expect(store.deleteReview({ownerId:'other'},review.id,deletion,allowed)).rejects.toThrow('not found');
   await expect(store.deleteReview(human,review.id,{...deletion,expectedRevision:1},allowed)).rejects.toThrow('Revision conflict');
   const result=await store.deleteReview(human,review.id,deletion,allowed);
   expect(await store.deleteReview(human,review.id,deletion,allowed)).toEqual(result);
   await expect(store.deleteReview(human,review.id,{...deletion,operationId:operation()},allowed)).rejects.toThrow('not found');
   expect(await store.listReviews(owner)).toEqual([]);
   expect((await store.getEvents(owner)).map(event=>event.type)).toEqual(['review.deleted']);
   await expect(store.getReview(owner,review.id)).rejects.toThrow('not found');
   await expect(store.ingest(owner,review.id,initial)).rejects.toThrow('not found');
   await expect(store.getSnapshot(owner,review.id,initial.snapshot.id)).rejects.toThrow('not found');
   expect(await store.getPublication(publication.id)).toEqual(publication);
   const replacement=await store.createReview(owner,{repository,branch:review.branch,producerId:'machine-1'});
   expect(replacement.id).not.toBe(review.id);
 });
 test('edits and tombstones survive sync, keep authorship and freeze the current publication',async()=>{
   const {owner,review,repository}=await fixture();
   const human={ownerId:owner.ownerId,authorName:'Owner'}, actor={...human,authorKind:'agent' as const,producerId:'machine-1'};
   const initial=ingest(review.id);
   await store.ingest(owner,review.id,initial);
   const edit={expectedRevision:1,operationId:operation(),threadId:'thread-1',body:'Revised feedback'};
   const beforePublish=await store.reviseComment(human,review.id,edit);
   expect(beforePublish.thread.body).toBe('Check this');
   expect(await store.reviseComment(human,review.id,edit)).toEqual(beforePublish);
   await expect(store.reviseComment({...human,authorName:'Someone else'},review.id,{...edit,expectedRevision:2,operationId:operation()})).rejects.toThrow('original author');
   await expect(store.reviseComment(actor,review.id,edit)).rejects.toThrow('signed-in owner');
   const publication=await store.publish(human,review.id,{operationId:operation(),expectedRevision:2,snapshotId:initial.snapshot.id,submissionIds:['submission-1'],summary:'Selected',repository});
   expect(publication.threads[0]!.body).toBe('Revised feedback');
   expect(publication.threads[0]!.revisions).toBeUndefined();
   const deleted=await store.reviseComment(human,review.id,{...edit,expectedRevision:3,operationId:operation(),body:null});
   expect(deleted.thread.resolved).toBe(true);
   expect(deleted.thread.revisions).toHaveLength(2);
   await store.ingest(owner,review.id,{...initial,expectedRevision:4,operationId:operation()});
   expect((await store.getReview(owner,review.id)).threads[0].revisions).toEqual(deleted.thread.revisions);
   expect((await store.getPublication(publication.id)).threads[0]!.body).toBe('Revised feedback');
   const restored={...initial,operationId:operation(),expectedRevision:5};
   restored.history.threads[0]!.revisions=structuredClone(deleted.thread.revisions);
   restored.history.threads[0]!.revisions![0]!.body='rewrite';
   await expect(store.ingest(owner,review.id,restored)).rejects.toThrow();
 });
 test('deleting a parent comment retains the ongoing conversation and reply parents',async()=>{
   const {owner,review}=await fixture();
   const human={ownerId:owner.ownerId,authorName:'Owner'};
   await store.ingest(owner,review.id,ingest(review.id));
   const {reply}=await store.reply(human,review.id,{expectedRevision:1,operationId:operation(),threadId:'thread-1',body:'Reply'});
   const {thread}=await store.reviseComment(human,review.id,{expectedRevision:2,operationId:operation(),threadId:'thread-1',body:null});
   expect(thread.resolved).toBe(false);
   const edited=await store.reviseComment(human,review.id,{expectedRevision:3,operationId:operation(),threadId:'thread-1',replyId:reply.id,body:'Updated reply'});
   expect(edited.thread.replies[0]!.id).toBe(reply.id);
   expect(edited.thread.replies[0]!.body).toBe('Reply');
   expect(edited.thread.replies[0]!.revisions).toHaveLength(1);
 });
 test('an agent walkthrough only updates the inspected snapshot',async()=>{
   const {owner,review}=await fixture();
   await store.ingest(owner,review.id,ingest(review.id));
   const agent={ownerId:owner.ownerId,authorKind:'agent' as const,authorName:'Reviewer'};
   const input={operationId:operation(),expectedRevision:1,snapshotId:'snapshot-1',body:'Review the new behaviour first.'};
   await expect(store.setSummary(agent,review.id,{...input,snapshotId:'older'})).rejects.toThrow('snapshot changed');
   expect((await store.setSummary(agent,review.id,input)).revision).toBe(2);
   expect((await store.getReview(owner,review.id)).summary).toBe(input.body);
 });
 test('atomic immutable snapshot and submitted history, idempotent replay',async()=>{const {owner,review}=await fixture();const input=ingest(review.id);const first=await store.ingest(owner,review.id,input);expect(first.revision).toBe(1);expect((await store.ingest(owner,review.id,input)).revision).toBe(1);const saved=await store.getReview(owner,review.id);expect(saved.snapshot.reviewId).toBe(review.id);expect(saved.threads).toHaveLength(1);expect(saved.submissions).toHaveLength(1);
 const bad=structuredClone(input);bad.operationId=operation();bad.expectedRevision=1;bad.snapshot.files[0]!.lines[1]!.text='rewrite';await expect(store.ingest(owner,review.id,bad)).rejects.toThrow('immutable');expect((await store.getReview(owner,review.id)).revision).toBe(1);});
 test('invalid anchor rolls back snapshot and history together',async()=>{const {owner,review}=await fixture();const bad=ingest(review.id);bad.history.threads[0]!.line=999;bad.history.threads[0]!.endLine=999;await expect(store.ingest(owner,review.id,bad)).rejects.toThrow('anchor');const saved=await store.getReview(owner,review.id);expect(saved.snapshots).toHaveLength(0);expect(saved.threads).toHaveLength(0);expect(saved.revision).toBe(0);});
 test('operation content collisions and expected revision conflicts fail',async()=>{const {owner,review}=await fixture();const input=ingest(review.id);await store.ingest(owner,review.id,input);const collision=structuredClone(input);collision.history.summary='Different';await expect(store.ingest(owner,review.id,collision)).rejects.toThrow('reused');await expect(store.ingest(owner,review.id,{...input,operationId:operation()})).rejects.toThrow('Revision conflict');});
 test('producer reassignment invalidates stale writers including replay',async()=>{const {owner,review}=await fixture();const input=ingest(review.id);await store.ingest(owner,review.id,input);const next=await store.reassignProducer(owner,review.id,{operationId:operation(),expectedRevision:1,producerId:'machine-2'});expect(next.producerGeneration).toBe(2);await expect(store.ingest(owner,review.id,input)).rejects.toThrow('generation');await store.ingest({...owner,producerId:'machine-2'},review.id,{...input,operationId:operation(),expectedRevision:2,producerGeneration:2});});
 test('policy revocation applies on replay and agents cannot forge human attribution',async()=>{const {owner,review}=await fixture();let input=ingest(review.id);const agent={...owner,authorKind:'agent' as const,authorName:'Codex'};await expect(store.ingest(agent,review.id,input)).rejects.toThrow('impersonate');await store.setPolicy(owner,review.id,{operationId:operation(),expectedRevision:0,policy:{agentApprove:true}});input.expectedRevision=1;input.history.threads[0]!.authorKind='agent';input.history.threads[0]!.authorName='Codex';input.history.submissions[0]!.authorKind='agent';input.history.submissions[0]!.authorName='Codex';input.history.submissions[0]!.verdict='approve';await store.ingest(agent,review.id,input);await store.setPolicy(owner,review.id,{operationId:operation(),expectedRevision:2,policy:{agentApprove:false}});await expect(store.ingest(agent,review.id,input)).rejects.toThrow('Policy denies');});
 test('publications freeze selected submitted history and enforce repository binding',async()=>{const {owner,repository,review}=await fixture();const input=ingest(review.id);await store.ingest(owner,review.id,input);const publication=await store.publish(owner,review.id,{operationId:operation(),expectedRevision:1,snapshotId:'snapshot-1',submissionIds:['submission-1'],summary:'Selected summary',repository});expect(publication.threads).toHaveLength(1);const updated=structuredClone(input);updated.operationId=operation();updated.expectedRevision=2;updated.history.threads[0]!.resolved=true;await store.ingest(owner,review.id,updated);expect((await store.getPublication(publication.id)).threads[0]!.resolved).toBe(false);await expect(store.publish(owner,review.id,{operationId:operation(),expectedRevision:3,snapshotId:'snapshot-1',submissionIds:[],summary:'x',repository:{...repository,id:'different'}})).rejects.toThrow('binding');expect((await store.getPublicationMetadata(publication.id)).repository).toEqual(repository);});
 test('drafts, absolute paths and agent resolution are rejected',async()=>{const {owner,review}=await fixture();const input=ingest(review.id);const draft=structuredClone(input);draft.history.threads[0]!.state='draft';await expect(store.ingest(owner,review.id,draft)).rejects.toThrow('submitted');const absolute=structuredClone(input);absolute.snapshot.files[0]!.path='/Users/private/test';await expect(store.ingest(owner,review.id,absolute)).rejects.toThrow('relative');await store.ingest(owner,review.id,input);const resolved=structuredClone(input);resolved.operationId=operation();resolved.expectedRevision=1;resolved.history.threads[0]!.resolved=true;await expect(store.ingest({...owner,authorKind:'agent',authorName:'Codex'},review.id,resolved)).rejects.toThrow('resolution');});
 test('event cursors are owner-scoped and concurrent versions have one winner',async()=>{const {owner,review}=await fixture();const a=ingest(review.id),b=ingest(review.id);const results=await Promise.allSettled([store.ingest(owner,review.id,a),store.ingest(owner,review.id,b)]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);const events=await store.getEvents(owner);expect(events).toHaveLength(2);expect(await store.getEvents(owner,events.at(-1)!.id)).toHaveLength(0);expect(await store.getEvents({ownerId:'other'})).toHaveLength(0);});
 test('offline direct feedback mutates saved snapshots and deduplicates replies',async()=>{const {owner,review}=await fixture();await store.ingest(owner,review.id,ingest(review.id));const agent={...owner,producerId:undefined,authorKind:'agent' as const,authorName:'Codex'};const reply={operationId:operation(),expectedRevision:1,threadId:'thread-1',body:'Working on it'};expect((await store.reply(agent,review.id,reply)).revision).toBe(2);expect((await store.reply(agent,review.id,reply)).revision).toBe(2);await store.setSummary(owner,review.id,{operationId:operation(),expectedRevision:2,body:'Offline summary'});await store.addNote(agent,review.id,{operationId:operation(),expectedRevision:3,body:'Offline note'});await store.resolveThread(owner,review.id,{operationId:operation(),expectedRevision:4,threadId:'thread-1',resolved:true});const result=await store.submitReview(owner,review.id,{operationId:operation(),expectedRevision:5,snapshotId:'snapshot-1',verdict:'approve',comments:[]});expect(result.revision).toBe(6);const saved=await store.getReview(owner,review.id);expect(saved.threads[0].replies).toHaveLength(1);expect(saved.summary).toBe('Offline summary');expect(saved.notes).toHaveLength(1);});
 test('remote submitted batches roll back entirely when one anchor is invalid',async()=>{const {owner,review}=await fixture();await store.ingest(owner,review.id,ingest(review.id));await expect(store.submitReview(owner,review.id,{operationId:operation(),expectedRevision:1,snapshotId:'snapshot-1',verdict:'comment',comments:[{fileKey:'file-key',side:'new',line:1,body:'Good'},{fileKey:'file-key',side:'new',line:100,body:'Bad'}]})).rejects.toThrow('Anchor');const saved=await store.getReview(owner,review.id);expect(saved.threads).toHaveLength(1);expect(saved.revision).toBe(1);});
 test('revoked historical approval survives new sync but its original action replay is denied',async()=>{const {owner,review}=await fixture();await store.setPolicy(owner,review.id,{operationId:operation(),expectedRevision:0,policy:{agentApprove:true}});const input=ingest(review.id,1);input.history.submissions[0]!.authorKind='agent';input.history.submissions[0]!.authorName='Codex';input.history.submissions[0]!.verdict='approve';await store.ingest(owner,review.id,input);await store.setPolicy(owner,review.id,{operationId:operation(),expectedRevision:2,policy:{agentApprove:false}});const next={...input,operationId:operation(),expectedRevision:3};expect((await store.ingest(owner,review.id,next)).revision).toBe(4);await expect(store.ingest(owner,review.id,input)).rejects.toThrow('Policy denies');});
 test('verified fork target uses target ACL and preserves source repository',async()=>{const {owner,repository,review}=await fixture();await store.ingest(owner,review.id,ingest(review.id));const target={...repository,id:'upstream-id',fullName:'upstream/repo'};const pub=await store.publish({...owner,publicationRepository:target},review.id,{operationId:operation(),expectedRevision:1,snapshotId:'snapshot-1',submissionIds:['submission-1'],summary:'Handoff',repository:target});expect(pub.repository).toEqual(target);expect(pub.sourceRepository).toEqual(repository);});
 test('feedback acknowledgments are explicit, deduplicated and retain history',async()=>{const {owner,review}=await fixture();await store.ingest(owner,review.id,ingest(review.id));expect((await store.getReview(owner,review.id)).acknowledgments).toHaveLength(0);const input={operationId:operation(),expectedRevision:1,submissionIds:['submission-1']};const first=await store.ackFeedback(owner,review.id,input);expect((await store.ackFeedback(owner,review.id,input)).acknowledgment.id).toBe(first.acknowledgment.id);const saved=await store.getReview(owner,review.id);expect(saved.acknowledgments).toHaveLength(1);expect(saved.submissions).toHaveLength(1);});
 test('local upload, offline hosted review, local pull and agent reply preserve exact history',async()=>{
 const {owner,review}=await fixture();const root=await mkdtemp(join(tmpdir(),'preflight-roundtrip-'));const repo=join(root,'repo');await mkdir(repo);const git=(...args:string[])=>{const result=Bun.spawnSync(['git',...args],{cwd:repo});if(result.exitCode)throw Error(result.stderr.toString());};git('init','-b','main');git('config','user.name','Local Owner');git('config','user.email','owner@example.invalid');await writeFile(join(repo,'file.ts'),'before\n');git('add','.');git('commit','-m','initial');git('checkout','-b','feature');await writeFile(join(repo,'file.ts'),'after\n');git('add','.');git('commit','-m','change');const core=new PreflightCore({home:join(root,'home')});
 try{const local=await core.addReview({cwd:repo,baseRef:'main'});core.configureSync(local.id,{enabled:true,remoteUrl:'https://preflight.example',remoteReviewId:review.id,producerId:'machine-1',producerGeneration:1,revision:0});await core.requestReview(local.id);const first=core.listOutbox()[0]!;await store.ingest(owner,review.id,first.payload);core.acknowledgeOutbox(first.id,{revision:1});core.reconcileRemote(local.id,await store.getReview(owner,review.id));
 const snapshot=local.snapshot!;await store.submitReview({...owner,authorName:'Remote Owner'},review.id,{operationId:operation(),expectedRevision:1,snapshotId:snapshot.id,verdict:'request_changes',comments:[{fileKey:snapshot.files[0]!.key,side:'new',line:1,body:'  Preserve original whitespace  '},{subject:'file',fileKey:snapshot.files[0]!.key,body:'Whole file'},{subject:'review',body:'Overall review'}]});core.reconcileRemote(local.id,await store.getReview(owner,review.id));const feedback=await core.getFeedback(local.id);expect(feedback.threads[0]!.body).toBe('  Preserve original whitespace  ');expect(feedback.acknowledgments).toHaveLength(0);expect(core.listOutbox()).toHaveLength(0);
 core.reply(feedback.threads[0]!.id,{body:'Fixed locally',authorKind:'agent',authorName:'Codex'});const reply=core.listOutbox()[0]!;expect(reply.payload.expectedRevision).toBe(2);await store.ingest(owner,review.id,reply.payload);core.acknowledgeOutbox(reply.id,{revision:3});expect((await store.getReview(owner,review.id)).threads[0].replies[0].authorName).toBe('Codex');
 core.reconcileRemote(local.id,await store.getReview(owner,review.id));const discussion=core.getReview(local.id).threads.find(t=>t.subject==='review')!;
 const parent=core.reply(discussion.id,{body:'Parent',authorKind:'agent',authorName:'Codex'});core.reply(discussion.id,{body:'Child',parentReplyId:parent.id,authorKind:'agent',authorName:'Codex'});core.setReaction(discussion.id,{emoji:'👍',active:true,authorKind:'agent',authorName:'Codex'});
 core.ackFeedback(local.id,{submissionIds:core.getReview(local.id).submissions.map(s=>s.id)},{authorKind:'agent',authorName:'Codex',sessionId:'working-agent-session'});
 for(const operation of core.listOutbox()){const result=await store.ingest(owner,review.id,operation.payload);core.acknowledgeOutbox(operation.id,{revision:result.revision});}
 let hosted=await store.getReview(owner,review.id);expect(hosted.threads.find((t:any)=>t.id===discussion.id).replies[1].parentReplyId).toBe(parent.id);expect(hosted.threads.find((t:any)=>t.id===discussion.id).reactions[0].emoji).toBe('👍');expect(hosted.acknowledgments[0].sessionId).toBe('working-agent-session');
 core.reconcileRemote(local.id,hosted);core.setReaction(discussion.id,{emoji:'👍',active:false,authorKind:'agent',authorName:'Codex'});const remove=core.listOutbox()[0]!;const removed=await store.ingest(owner,review.id,remove.payload);core.acknowledgeOutbox(remove.id,{revision:removed.revision});
 await store.setReaction(owner,review.id,{operationId:operation(),expectedRevision:removed.revision,threadId:discussion.id,replyId:parent.id,emoji:'🎉',active:true});hosted=await store.getReview(owner,review.id);core.reconcileRemote(local.id,hosted);
 expect(core.getReview(local.id).threads.find(t=>t.id===discussion.id)!.reactions).toEqual([]);expect(core.getReview(local.id).threads.find(t=>t.id===discussion.id)!.replies[0]!.reactions?.[0]?.emoji).toBe('🎉');expect(core.getReview(local.id).acknowledgments).toHaveLength(1);

 }finally{core.close();await rm(root,{recursive:true,force:true});}
 });
 test('cached hosted inbox reflects pending, agent work, approval and stale snapshots',async()=>{const {owner,review}=await fixture();expect((await store.listReviews(owner))[0]!.inboxState).toBe('needs_review');const initial=ingest(review.id);await store.ingest(owner,review.id,initial);expect((await store.listReviews(owner))[0]!.inboxState).toBe('waiting_on_agent');expect((await store.listReviews(owner))[0]!.openThreadCount).toBe(1);await store.resolveThread(owner,review.id,{operationId:operation(),expectedRevision:1,threadId:'thread-1',resolved:true});await store.submitReview(owner,review.id,{operationId:operation(),expectedRevision:2,snapshotId:'snapshot-1',verdict:'approve'});expect((await store.listReviews(owner))[0]!.inboxState).toBe('approved');const next=structuredClone(initial);next.operationId=operation();next.expectedRevision=3;next.snapshot.id='snapshot-2';next.snapshot.hash='new-hash';next.history.threads[0]!.resolved=true;await store.ingest(owner,review.id,next);expect((await store.listReviews(owner))[0]!.inboxState).toBe('stale');expect((await store.listReviews(owner))[0]!.latestVerdict).toBe('approve');});
 test('file and review subjects, nested replies and reactions are atomic and idempotent',async()=>{
  const {owner,review}=await fixture();await store.ingest(owner,review.id,ingest(review.id));
  const submitted=await store.submitReview(owner,review.id,{operationId:operation(),expectedRevision:1,snapshotId:'snapshot-1',verdict:'comment',comments:[{subject:'review',body:'Overall'},{subject:'file',fileKey:'file-key',body:'File discussion'}]});
  const thread=submitted.threads[0]!,file=submitted.threads[1]!;expect(thread.fileKey).toBe('');expect(file.line).toBe(0);
  await expect(store.submitReview(owner,review.id,{operationId:operation(),expectedRevision:2,snapshotId:'snapshot-1',verdict:'comment',comments:[{subject:'review',body:'Good'},{subject:'file',fileKey:'missing',body:'Bad'}]})).rejects.toThrow('absent');
  expect((await store.getReview(owner,review.id)).threads).toHaveLength(3);
  const first=await store.reply(owner,review.id,{operationId:operation(),expectedRevision:2,threadId:thread.id,body:'Parent'});
  await expect(store.reply(owner,review.id,{operationId:operation(),expectedRevision:3,threadId:file.id,parentReplyId:first.reply.id,body:'Wrong thread'})).rejects.toThrow('this thread');
  const child=await store.reply(owner,review.id,{operationId:operation(),expectedRevision:3,threadId:thread.id,parentReplyId:first.reply.id,body:'Child'});expect(child.reply.parentReplyId).toBe(first.reply.id);
  const reaction={operationId:operation(),expectedRevision:4,threadId:thread.id,replyId:child.reply.id,emoji:'❤️' as const,active:true};
  const reacted=await store.setReaction(owner,review.id,reaction);expect(reacted.revision).toBe(5);expect((await store.setReaction(owner,review.id,reaction)).revision).toBe(5);
  expect((await store.setReaction(owner,review.id,{...reaction,operationId:operation(),expectedRevision:5})).revision).toBe(5);
  const agent={...owner,authorKind:'agent' as const,authorName:'Codex'};await store.setReaction(agent,review.id,{...reaction,operationId:operation(),expectedRevision:5});
  const removed=await store.setReaction(owner,review.id,{...reaction,operationId:operation(),expectedRevision:6,active:false});expect(removed.thread.replies[1]!.reactions?.map(r=>r.authorName)).toEqual(['Codex']);
  await expect(store.setReaction(owner,review.id,{...reaction,operationId:operation(),expectedRevision:7,emoji:'bad' as any})).rejects.toThrow('Invalid');
  await store.setPolicy(owner,review.id,{operationId:operation(),expectedRevision:7,policy:{agentReply:false}});await expect(store.setReaction(agent,review.id,{...reaction,operationId:operation(),expectedRevision:8,active:false})).rejects.toThrow('Policy');
 });
 test('ingestion preserves mutable reactions and nesting while rejecting cycles and impersonation',async()=>{
  const {owner,review}=await fixture();const input=ingest(review.id);const thread=input.history.threads[0]!;
  thread.subject='review';thread.fileKey='';thread.line=0;thread.endLine=0;
  thread.replies=[{id:'parent',body:'Parent',authorKind:'human',authorName:'Owner',createdAt:thread.createdAt},{id:'child',body:'Child',authorKind:'agent',authorName:'Codex',parentReplyId:'parent',createdAt:thread.createdAt}];
  thread.reactions=[{emoji:'👍',authorKind:'human',authorName:'Owner',createdAt:thread.createdAt}];await store.ingest(owner,review.id,input);
  const next=structuredClone(input);next.operationId=operation();next.expectedRevision=1;next.history.threads[0]!.reactions=[];await store.ingest(owner,review.id,next);expect((await store.getReview(owner,review.id)).threads[0].reactions).toEqual([]);
  const cycle=structuredClone(next);cycle.operationId=operation();cycle.expectedRevision=2;cycle.history.threads[0]!.replies[0]!.parentReplyId='child';await expect(store.ingest(owner,review.id,cycle)).rejects.toThrow('cycle');
  const forged=structuredClone(next);forged.operationId=operation();forged.expectedRevision=2;forged.history.threads[0]!.reactions=thread.reactions;await expect(store.ingest({...owner,authorKind:'agent',authorName:'Codex'},review.id,forged)).rejects.toThrow('impersonate');
  const rewrite=structuredClone(next);rewrite.operationId=operation();rewrite.expectedRevision=2;rewrite.history.threads[0]!.subject='file';rewrite.history.threads[0]!.fileKey='file-key';await expect(store.ingest(owner,review.id,rewrite)).rejects.toThrow('immutable');
  expect((await store.getReview(owner,review.id)).revision).toBe(2);
 });
 test('forge receipts serialize success replay and reject mismatched content and revoked access',async()=>{
  const {owner,review}=await fixture();const input={operationId:operation(),kind:'comment',payload:{body:'Hello'}};let calls=0;const work=async()=>({id:'external',calls:++calls});
  const results=await Promise.all([store.runForgeOperation(owner,review.id,input,work),store.runForgeOperation(owner,review.id,input,work)]);expect(calls).toBe(1);expect(results[0]).toEqual(results[1]);
  await expect(store.runForgeOperation(owner,review.id,{...input,payload:{body:'Different'}},work)).rejects.toThrow('reused');
  await expect(store.runForgeOperation({...owner,ownerId:'other'},review.id,input,work)).rejects.toThrow('not found');
  await expect(store.runForgeOperation({...owner,authorKind:'agent',authorName:'Codex'},review.id,input,work)).rejects.toThrow('Policy');
 });

 test('link receipts persist bindings atomically and provider actions reject stale targets',async()=>{
  const {owner,review,repository}=await fixture();const binding={repository,pullRequestId:12,url:'https://github.com/owner/repo/pull/12'},input={operationId:operation(),binding};
  expect(await store.linkForgeBinding(owner,review.id,input)).toEqual(binding);expect(await store.linkForgeBinding(owner,review.id,input)).toEqual(binding);expect((await store.getReview(owner,review.id)).forgeBinding).toEqual(binding);
  const receipt={operationId:operation(),kind:'comment',payload:{binding,body:'Hello'}};let calls=0;await store.runForgeOperation(owner,review.id,receipt,async()=>({id:++calls}));
  await store.setForgeBinding(owner,review.id,{...binding,pullRequestId:13,url:'https://github.com/owner/repo/pull/13'});
  await expect(store.runForgeOperation(owner,review.id,receipt,async()=>({id:++calls}))).rejects.toThrow('binding changed');expect(calls).toBe(1);
  await expect(store.linkForgeBinding(owner,review.id,{...input,binding:{...binding,pullRequestId:14}})).rejects.toThrow('reused');expect((await store.getForgeBinding(owner,review.id)).pullRequestId).toBe(13);
 });

});
