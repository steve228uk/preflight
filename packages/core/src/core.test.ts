import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PreflightCore } from './index';
const cleanups: Array<()=>Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
async function setup(scope:'committed'|'working'='committed') {
  const root = await mkdtemp(join(tmpdir(),'preflight-test-')); const repo = join(root,'repo'); await mkdir(repo);
  const git = (...args:string[]) => { const p = Bun.spawnSync(['git',...args],{cwd:repo}); if(p.exitCode) throw new Error(p.stderr.toString()); return p.stdout.toString().trim(); };
  git('init','-b','main'); git('config','user.name','Test'); git('config','user.email','test@example.invalid');
  await writeFile(join(repo,'hello.ts'),'const before = 1;\nconst context = 2;\n'); git('add','.'); git('commit','-m','initial'); git('checkout','-b','feature');
  await writeFile(join(repo,'hello.ts'),'const after = 3;\nconst context = 2;\n'); if(scope==='committed'){git('add','.');git('commit','-m','change');}
  const core = new PreflightCore({home:join(root,'home')}); cleanups.push(async()=>{core.close();await rm(root,{recursive:true,force:true});});
  const review = await core.addReview({cwd:repo,baseRef:'main',scope}); return {root,repo,git,core,review};
}
test('stable IDs, immutable snapshots, valid anchors and draft exclusion',async()=>{
  const {repo,core,review}=await setup(); const snapshot=review.snapshot!;
  expect((await core.addReview({cwd:repo})).id).toBe(review.id);
  expect((await core.captureSnapshot(review.id)).id).toBe(snapshot.id);
  const file=snapshot.files[0]!; expect(file.path).toBe('hello.ts');
  expect(()=>core.addComment(review.id,{snapshotId:snapshot.id,fileKey:file.key,side:'old',line:100,body:'bad'})).toThrow('Anchor line');
  const thread=core.addComment(review.id,{snapshotId:snapshot.id,fileKey:file.key,side:'new',line:1,body:'Please check'});
  expect((await core.getFeedback(review.id)).threads).toHaveLength(0);
  await core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'request_changes',commentIds:[thread.id]});
  expect((await core.getFeedback(review.id)).threads).toHaveLength(1);expect((await core.checkReview(review.id)).ok).toBe(false);
  expect(core.getSnapshot(snapshot.id)).toEqual(snapshot);
});
test('approval is exact and committed changes stale it',async()=>{
  const {repo,core,review,git}=await setup(); const snapshot=review.snapshot!;
  await core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'approve'}); expect((await core.checkReview(review.id)).ok).toBe(true);
  await writeFile(join(repo,'hello.ts'),'const after = 4;\n'); git('add','.');git('commit','-m','another');
  expect((await core.checkReview(review.id)).status).toBe('stale');
  expect(core.getSnapshot(snapshot.id).files[0]!.diff).toContain('const after = 3');
  await expect(core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'approve'})).rejects.toThrow('snapshot changed');
});
test('working scope captures staged plus unstaged net change and untracked files',async()=>{
  const {repo,core,review,git}=await setup('working');
  git('add','.'); await writeFile(join(repo,'hello.ts'),'const final = 5;\n'); await writeFile(join(repo,'new.ts'),'untracked\n');
  const snap=await core.captureSnapshot(review.id); expect(snap.files).toHaveLength(2);expect(snap.files.find(f=>f.path==='hello.ts')!.diff).toContain('const final = 5');
  await core.submitReview(review.id,{snapshotId:snap.id,verdict:'approve'}); expect((await core.checkReview(review.id)).status).toBe('working_approved');
  await writeFile(join(repo,'new.ts'),'changed\n'); expect((await core.checkReview(review.id)).status).toBe('stale');
});
test('invalid batches publish nothing and capability policy defaults deny approve/resolve',async()=>{
  const {core,review}=await setup(); const snapshot=review.snapshot!; const actor={authorKind:'agent' as const,authorName:'Codex'};
  const thread=core.addComment(review.id,{snapshotId:snapshot.id,fileKey:snapshot.files[0]!.key,side:'new',line:1,body:'Check'});
  await expect(core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'comment',commentIds:[thread.id,'missing']})).rejects.toThrow();
  expect((await core.getFeedback(review.id)).threads).toHaveLength(0);
  await core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'comment',commentIds:[thread.id]});
  await expect(core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'approve',...actor})).rejects.toThrow('policy');
  expect(()=>core.resolveThread(thread.id,{resolved:true,...actor})).toThrow('policy');
  expect(()=>core.setPolicy(review.id,{agentApprove:true},actor)).toThrow('owner');
  core.setPolicy(review.id,{agentApprove:true,agentResolve:true});
  core.resolveThread(thread.id,{resolved:true,...actor}); await core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'approve',...actor});
  expect((await core.checkReview(review.id)).ok).toBe(true);
});
test('agents cannot publish another author drafts',async()=>{
  const {core,review}=await setup(); const snapshot=review.snapshot!;
  const thread=core.addComment(review.id,{snapshotId:snapshot.id,fileKey:snapshot.files[0]!.key,side:'new',line:1,body:'Private'});
  await expect(core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'comment',commentIds:[thread.id],authorKind:'agent',authorName:'Agent'})).rejects.toThrow('your draft');
});
test('legacy import is explicit, repeatable, keeps authors and grants no approval',async()=>{
  const {core,review,repo,root}=await setup(); const path=join(root,'legacy.json');
  await writeFile(path,JSON.stringify({meta:{repo,base:'main',id:'old'},data:{summary:'Legacy summary',threads:[{file:'hello.ts',line:1,side:'new',comments:[{author:'Stephen',body:'Original'},{author:'Claude',body:'Reply'}]}]}}));
  expect((await core.importJson({path}))[0]!.imported).toBe(true); expect((await core.importJson({path}))[0]!.imported).toBe(false);
  const feedback=await core.getFeedback(review.id);expect(feedback.threads).toHaveLength(1);expect(feedback.threads[0]!.authorName).toBe('Stephen');expect(feedback.threads[0]!.replies[0]!.authorName).toBe('Claude');expect(feedback.threads[0]!.outdated).toBe(true);expect((await core.checkReview(review.id)).ok).toBe(false);
});
test('concurrent captures converge, preserve summary and do not mutate index',async()=>{
  const {core,review,repo}=await setup('working'); const index=await readFile(join(repo,'.git','index'));
  await writeFile(join(repo,'hello.ts'),'new contents\n');
  const pending=Promise.all([core.captureSnapshot(review.id),core.captureSnapshot(review.id)]);core.setSummary(review.id,{body:'Keep me'});
  const [a,b]=await pending;expect(a.id).toBe(b.id);expect(core.getReview(review.id).summary).toBe('Keep me');expect(await readFile(join(repo,'.git','index'))).toEqual(index);
  expect(()=>core.setSummary(review.id,{snapshotId:review.snapshot!.id,body:'Old walkthrough'})).toThrow('snapshot changed');
  expect(core.getReview(review.id).summary).toBe('Keep me');
  expect(core.setSummary(review.id,{snapshotId:a.id,body:'Current walkthrough'}).body).toBe('Current walkthrough');
});
test('rename retains canonical new path and old side anchors',async()=>{
 const {core,review,repo,git}=await setup();git('mv','hello.ts','renamed.ts');git('commit','-m','rename');const snap=await core.captureSnapshot(review.id);
 expect(snap.files[0]!.path).toBe('renamed.ts'); expect(snap.files[0]!.oldPath).toBe('hello.ts');
});
test('untracked symlinks fail closed',async()=>{
 const {core,review,repo,root}=await setup('working');await writeFile(join(root,'outside'),'secret');await symlink(join(root,'outside'),join(repo,'link'));
 await expect(core.captureSnapshot(review.id)).rejects.toThrow('non-regular');
});
test('approval cannot bypass unresolved submitted threads',async()=>{
 const {core,review}=await setup();const s=review.snapshot!;const t=core.addComment(review.id,{snapshotId:s.id,fileKey:s.files[0]!.key,side:'new',line:1,body:'Fix before approval'});
 await core.submitReview(review.id,{snapshotId:s.id,verdict:'approve',commentIds:[t.id]});expect((await core.checkReview(review.id)).status).toBe('unresolved');core.resolveThread(t.id,{resolved:true});expect((await core.checkReview(review.id)).ok).toBe(true);
});
test('request captures latest; feedback and export survive missing checkout',async()=>{
 const {core,review,repo}=await setup('working');await writeFile(join(repo,'hello.ts'),'changed again\n');const request=await core.requestReview(review.id);expect(request.snapshotId).not.toBe(review.latestSnapshotId);
 core.setSummary(review.id,{body:'Saved summary'});await rm(repo,{recursive:true});expect((await core.getFeedback(review.id)).summary).toBe('Saved summary');expect(await core.exportReview(review.id)).toContain('Saved summary');
});
test('scope transitions invalidate approval, archive releases stable branch identity',async()=>{
 const {core,review,repo}=await setup('working');await core.submitReview(review.id,{snapshotId:review.snapshot!.id,verdict:'approve'});
 const updated=await core.updateReview(review.id,{scope:'committed'});expect(updated.id).toBe(review.id);expect((await core.checkReview(review.id)).status).toBe('stale');
 core.archiveReview(review.id);expect((await core.checkReview(review.id)).status).toBe('archived');expect((await core.addReview({cwd:repo,baseRef:'main'})).id).not.toBe(review.id);
});
test('legacy data with unavailable repo archives intact and import remains idempotent',async()=>{
 const {core,root}=await setup();const path=join(root,'offline.json');await writeFile(path,JSON.stringify({meta:{repo:join(root,'missing'),head:'old-branch',id:'offline'},data:{threads:[{file:'gone.ts',line:7,comments:[{author:'Original Name',body:'Historical'}]}]}}));
 const result=(await core.importJson({path}))[0]!;expect(core.getReview(result.reviewId).status).toBe('archived');expect((await core.getFeedback(result.reviewId)).threads[0]!.authorName).toBe('Original Name');expect((await core.importJson({path}))[0]!.imported).toBe(false);
});
test('feedback remains until explicit acknowledgment and history is retained',async()=>{
 const {core,review}=await setup();const sub=await core.submitReview(review.id,{snapshotId:review.snapshot!.id,verdict:'comment'});expect((await core.getFeedback(review.id)).acknowledgments).toHaveLength(0);
 core.ackFeedback(review.id,{submissionIds:[sub.id]},{authorKind:'agent',authorName:'Codex'});const feedback=await core.getFeedback(review.id);expect(feedback.acknowledgments).toHaveLength(1);expect(feedback.submissions).toHaveLength(1);
});
test('literal pathspecs, deleted and unicode files have canonical anchors',async()=>{
 const {core,review,repo,git}=await setup();await writeFile(join(repo,':(glob)*'),'literal no newline');await writeFile(join(repo,'日本語.ts'),'Unicode\n');git('rm','hello.ts');git('add','--all');git('commit','-m','unusual paths');const s=await core.captureSnapshot(review.id);
 expect(s.files).toHaveLength(3);const literal=s.files.find(f=>f.path===':(glob)*')!;expect(literal.lines).toHaveLength(1);expect(literal.lines[0]!.text).toBe('literal no newline');
 const deleted=s.files.find(f=>f.path==='hello.ts')!;expect(deleted.status).toBe('D');expect(deleted.lines.every(l=>l.side==='old')).toBe(true);
 const unicode=s.files.find(f=>f.path==='日本語.ts')!;expect(core.addComment(review.id,{snapshotId:s.id,fileKey:unicode.key,side:'new',line:1,body:'Unicode anchor'}).line).toBe(1);
});
test('rename plus replacement old path never combines unrelated file anchors',async()=>{
 const {core,review,repo,git}=await setup();git('mv','hello.ts','renamed.ts');await writeFile(join(repo,'hello.ts'),'brand new file\n');git('add','--all');git('commit','-m','rename and replace');const s=await core.captureSnapshot(review.id);
 expect(s.files).toHaveLength(2);expect(s.files.find(f=>f.path==='renamed.ts')!.lines.some(l=>l.text==='brand new file')).toBe(false);expect(s.files.find(f=>f.path==='hello.ts')!.lines.some(l=>l.text==='const after = 3;')).toBe(false);
});
test('opt-in sync queues frozen durable uploads and explicit acknowledgments',async()=>{
 const {core,review,root,repo}=await setup();expect((await core.requestReview(review.id)).outboxId).toBeNull();expect(core.listOutbox()).toHaveLength(0);
 core.configureSync(review.id,{enabled:true,remoteUrl:'https://preflight.example',remoteReviewId:'remote-review',producerId:'machine',producerGeneration:1,revision:0});const request=await core.requestReview(review.id);expect(request.outboxId).toBeTruthy();const op=core.listOutbox()[0]!;expect(JSON.stringify(op.payload)).not.toContain(repo);expect(op.payload.history.threads).toHaveLength(0);
 core.setSummary(review.id,{body:'After enqueue'});expect(core.listOutbox()[0]!.payload.history.summary).toBe('');core.failOutbox(op.id,'Network unavailable');expect(core.listOutbox()[0]!.attempts).toBe(1);
 const reopened=new PreflightCore({home:join(root,'home')});expect(reopened.listOutbox()).toHaveLength(2);reopened.close();core.acknowledgeOutbox(op.id,{revision:1});expect(core.listOutbox()).toHaveLength(1);core.acknowledgeOutbox(core.listOutbox()[0]!.id,{revision:2});expect(core.listOutbox()).toHaveLength(0);expect(core.getSync(review.id)!.revision).toBe(2);
});
test('sync disable pauses pending uploads and producer reassignment supersedes them',async()=>{
 const {core,review}=await setup();const binding={enabled:true,remoteUrl:'http://localhost:4900',remoteReviewId:'remote',producerId:'first',producerGeneration:1,revision:0};core.configureSync(review.id,binding);await core.requestReview(review.id);expect(core.listOutbox()).toHaveLength(1);core.configureSync(review.id,{...binding,enabled:false});expect(core.listOutbox()).toHaveLength(0);core.configureSync(review.id,{...binding,producerId:'next',producerGeneration:2});expect(core.listOutbox()).toHaveLength(0);
});
function remoteCopy(core:PreflightCore,reviewId:string,revision:number){const review=structuredClone(core.getReview(reviewId));return {...review,id:'remote',revision,producerId:'machine',producerGeneration:1,snapshots:core.listSnapshots(reviewId).map(s=>({...s,reviewId:'remote'})),threads:review.threads.filter(t=>t.state==='submitted').map(t=>({...t,reviewId:'remote'})),submissions:review.submissions.map(s=>({...s,reviewId:'remote'}))};}
function bind(core:PreflightCore,reviewId:string){core.configureSync(reviewId,{enabled:true,remoteUrl:'https://preflight.example',remoteReviewId:'remote',producerId:'machine',producerGeneration:1,revision:0});}
test('remote submitted feedback reaches local hooks without acknowledging or replacing drafts',async()=>{
 const {core,review}=await setup();bind(core,review.id);const s=review.snapshot!;const draft=core.addComment(review.id,{snapshotId:s.id,fileKey:s.files[0]!.key,side:'new',line:1,body:'Local private draft'});const remote=remoteCopy(core,review.id,1);remote.threads=[{...draft,id:'remote-thread',reviewId:'remote',body:'Hosted feedback',authorName:'Remote reviewer',state:'submitted',outdated:false}];remote.submissions=[{id:'remote-sub',reviewId:'remote',snapshotId:s.id,verdict:'request_changes',commentIds:['remote-thread'],createdAt:new Date().toISOString(),authorKind:'human',authorName:'Remote reviewer'}];
 expect(core.reconcileRemote(review.id,remote).conflict).toBe(false);const feedback=await core.getFeedback(review.id);expect(feedback.threads[0]!.authorName).toBe('Remote reviewer');expect(feedback.acknowledgments).toHaveLength(0);expect(core.getReview(review.id).threads.find(t=>t.id===draft.id)!.state).toBe('draft');expect((await core.checkReview(review.id)).status).toBe('request_changes');
});
test('remote reconciliation rejects immutable source changes, draft collisions and stale revisions atomically',async()=>{
 const {core,review}=await setup();bind(core,review.id);const original=remoteCopy(core,review.id,1);core.reconcileRemote(review.id,original);const bad=structuredClone(original);bad.revision=2;bad.snapshots[0]!.files[0]!.diff='rewritten';expect(()=>core.reconcileRemote(review.id,bad)).toThrow('immutable source');expect(core.getSync(review.id)!.revision).toBe(1);expect(()=>core.reconcileRemote(review.id,{...original,revision:0})).toThrow('stale');
 const s=review.snapshot!;const draft=core.addComment(review.id,{snapshotId:s.id,fileKey:s.files[0]!.key,side:'new',line:1,body:'draft'});const collision=remoteCopy(core,review.id,2);collision.threads=[{...draft,state:'submitted',outdated:false}];expect(()=>core.reconcileRemote(review.id,collision)).toThrow('draft');
});
test('remote and local replies merge, policy tightens, and summary conflicts require explicit resolution',async()=>{
 const {core,review}=await setup();const s=review.snapshot!;const thread=core.addComment(review.id,{snapshotId:s.id,fileKey:s.files[0]!.key,side:'new',line:1,body:'Original'});await core.submitReview(review.id,{snapshotId:s.id,verdict:'comment',commentIds:[thread.id]});bind(core,review.id);const initial=remoteCopy(core,review.id,1);core.reconcileRemote(review.id,initial);core.reply(thread.id,{body:'Local agent reply',authorKind:'agent',authorName:'Codex'});core.setSummary(review.id,{body:'Local summary'});core.setPolicy(review.id,{agentApprove:true});
 const remote=structuredClone(initial);remote.revision=2;remote.summary='Remote summary';remote.threads[0]!.replies.push({id:'remote-reply',body:'Remote response',authorKind:'human',authorName:'Reviewer',createdAt:new Date().toISOString()});expect(core.reconcileRemote(review.id,remote).conflict).toBe(true);expect(core.getPolicy(review.id).agentApprove).toBe(false);expect((await core.getFeedback(review.id)).threads[0]!.replies.map(r=>r.body)).toEqual(['Remote response','Local agent reply']);await expect(core.resolveSyncConflict(review.id)).rejects.toThrow('Choose');await core.resolveSyncConflict(review.id,{summary:'local'});expect(core.listOutbox()).toHaveLength(1);expect(core.listOutbox()[0]!.payload.expectedRevision).toBe(2);expect(core.listOutbox()[0]!.payload.history.summary).toBe('Local summary');
});
test('cached inbox follows review actions without reading the current worktree',async()=>{
 const {core,review,repo,git}=await setup();const s=review.snapshot!;expect(core.listReviews()[0]!.inboxState).toBe('needs_review');const draft=core.addComment(review.id,{snapshotId:s.id,fileKey:s.files[0]!.key,side:'new',line:1,body:'Comment'});expect(core.listReviews()[0]!.openThreadCount).toBe(0);await core.submitReview(review.id,{snapshotId:s.id,verdict:'comment',commentIds:[draft.id]});expect(core.listReviews()[0]!.inboxState).toBe('waiting_on_agent');expect(core.listReviews()[0]!.openThreadCount).toBe(1);core.resolveThread(draft.id,{resolved:true});await core.submitReview(review.id,{snapshotId:s.id,verdict:'approve'});expect(core.listReviews()[0]!.inboxState).toBe('approved');expect(core.listReviews()[0]!.latestSubmissionMatchesSnapshot).toBe(true);
 await writeFile(join(repo,'hello.ts'),'changed later\n');git('add','.');git('commit','-m','change');await core.captureSnapshot(review.id);expect(core.listReviews()[0]!.inboxState).toBe('stale');expect(core.listReviews()[0]!.latestSubmissionMatchesSnapshot).toBe(false);await core.requestReview(review.id);expect(core.listReviews()[0]!.inboxState).toBe('needs_review');await rm(repo,{recursive:true});expect(core.listReviews()[0]!.inboxState).toBe('needs_review');
});
test('file and review discussions keep drafts private, preserve exact scopes and export readable anchors',async()=>{
 const {core,review}=await setup();const snapshot=review.snapshot!;
 const file=core.addComment(review.id,{snapshotId:snapshot.id,subject:'file',fileKey:snapshot.files[0]!.key,body:'File design'});
 const general=core.addComment(review.id,{snapshotId:snapshot.id,subject:'review',body:'Review design'});
 expect(file.line).toBe(0);expect(general.fileKey).toBe('');expect((await core.getFeedback(review.id)).threads).toHaveLength(0);
 expect(()=>core.addComment(review.id,{snapshotId:snapshot.id,subject:'file',fileKey:'missing',body:'bad'})).toThrow('absent');
 expect(()=>core.addComment(review.id,{snapshotId:snapshot.id,subject:'review',fileKey:snapshot.files[0]!.key,body:'bad'})).toThrow('cannot');
 expect(()=>core.addComment(review.id,{snapshotId:snapshot.id,subject:'file',fileKey:snapshot.files[0]!.key,line:1,body:'bad'})).toThrow('cannot');
 expect(()=>core.addComment(review.id,{snapshotId:snapshot.id,subject:'unknown' as any,body:'bad'})).toThrow('subject');
 await core.submitReview(review.id,{snapshotId:snapshot.id,verdict:'comment'});const markdown=await core.exportReview(review.id);
 expect(markdown).toContain('hello.ts (entire file)');expect(markdown).toContain('Review discussion');expect(markdown).not.toContain(':0');
 const first=core.reply(general.id,{body:'First reply'});const nested=core.reply(general.id,{body:'Nested reply',parentReplyId:first.id,authorKind:'agent',authorName:'Codex'});
 expect(nested.parentReplyId).toBe(first.id);expect(()=>core.reply(file.id,{body:'Cross-thread',parentReplyId:first.id})).toThrow('this thread');
 expect(await core.exportReview(review.id)).toContain(`Codex (reply to ${first.authorName}): Nested reply`);
});
test('reaction desired state is idempotent, actor scoped and follows draft and policy boundaries',async()=>{
 const {core,review}=await setup();const thread=core.addComment(review.id,{snapshotId:review.snapshot!.id,subject:'review',body:'Discussion'}),agent={authorKind:'agent' as const,authorName:'Codex'};
 expect(()=>core.setReaction(thread.id,{emoji:'👍',active:true,...agent})).toThrow('cannot');
 core.setReaction(thread.id,{emoji:'👍',active:true});core.setReaction(thread.id,{emoji:'👍',active:true});
 expect(core.getReview(review.id).threads[0]!.reactions).toHaveLength(1);expect((await core.getFeedback(review.id)).threads).toHaveLength(0);
 await core.submitReview(review.id,{snapshotId:review.snapshot!.id,verdict:'comment'});
 core.setReaction(thread.id,{emoji:'👍',active:true,...agent});core.setReaction(thread.id,{emoji:'👍',active:false});
 expect(core.getReview(review.id).threads[0]!.reactions?.map(r=>r.authorName)).toEqual(['Codex']);
 const reply=core.reply(thread.id,{body:'Reply'});core.setReaction(thread.id,{replyId:reply.id,emoji:'❤️',active:true,...agent});
 expect(core.getReview(review.id).threads[0]!.replies[0]!.reactions).toHaveLength(1);
 expect(()=>core.setReaction(thread.id,{replyId:'wrong',emoji:'👍',active:true})).toThrow('not found');
 expect(()=>core.setReaction(thread.id,{emoji:'wrong' as any,active:true})).toThrow('Invalid');
 core.setPolicy(review.id,{agentReply:false});expect(()=>core.setReaction(thread.id,{emoji:'👍',active:false,...agent})).toThrow('cannot');
});
test('sync preserves discussion subjects, nested replies, reaction removal and original body checks',async()=>{
 const {core,review}=await setup();const thread=core.addComment(review.id,{snapshotId:review.snapshot!.id,subject:'review',body:'Discussion'});
 await core.submitReview(review.id,{snapshotId:review.snapshot!.id,verdict:'comment'});const first=core.reply(thread.id,{body:'Parent'});core.reply(thread.id,{body:'Child',parentReplyId:first.id});core.setReaction(thread.id,{emoji:'👍',active:true});
 bind(core,review.id);const remote=remoteCopy(core,review.id,1);core.reconcileRemote(review.id,remote);
 const removed=structuredClone(remote);removed.revision=2;removed.threads[0]!.reactions=[];core.reconcileRemote(review.id,removed);
 expect(core.getReview(review.id).threads[0]!.reactions).toEqual([]);expect(core.getReview(review.id).threads[0]!.replies[1]!.parentReplyId).toBe(first.id);
 const changed=structuredClone(removed);changed.revision=3;changed.threads[0]!.replies[1]!.body='Edited';expect(()=>core.reconcileRemote(review.id,changed)).toThrow('original');
 const cyclic=structuredClone(removed);cyclic.revision=3;cyclic.threads[0]!.replies[0]!.parentReplyId=cyclic.threads[0]!.replies[1]!.id;expect(()=>core.reconcileRemote(review.id,cyclic)).toThrow('cycle');
 core.setReaction(thread.id,{emoji:'🚀',active:true});const concurrent=structuredClone(removed);concurrent.revision=3;concurrent.threads[0]!.reactions=[{emoji:'🎉',authorKind:'human',authorName:'Remote reviewer',createdAt:new Date().toISOString()}];expect(core.reconcileRemote(review.id,concurrent).conflict).toBe(true);
 expect(core.getReview(review.id).threads[0]!.reactions?.map(r=>r.emoji)).toEqual(['🚀','🎉']);
 await core.resolveSyncConflict(review.id);expect(core.listOutbox()[0]!.payload.history.threads[0].subject).toBe('review');expect(core.listOutbox()[0]!.payload.history.threads[0].reactions[0].emoji).toBe('🚀');
});
test('legacy omitted line subject remains compatible and acknowledgments synchronize without implying reads',async()=>{
 const {core,review}=await setup();const thread=core.addComment(review.id,{snapshotId:review.snapshot!.id,fileKey:review.snapshot!.files[0]!.key,side:'new',line:1,body:'Line'});const sub=await core.submitReview(review.id,{snapshotId:review.snapshot!.id,verdict:'approve'});
 bind(core,review.id);const remote=remoteCopy(core,review.id,1);delete remote.threads[0]!.subject;core.reconcileRemote(review.id,remote);expect(core.getReview(review.id).threads[0]!.subject).toBe('line');expect(core.getReview(review.id).acknowledgments).toHaveLength(0);
 const ack=core.ackFeedback(review.id,{submissionIds:[sub.id]},{authorKind:'agent',authorName:'Codex',sessionId:'session-one'});expect(core.listOutbox()[0]!.payload.history.acknowledgments[0].sessionId).toBe('session-one');
 const pulled=remoteCopy(core,review.id,2);pulled.acknowledgments=[{...ack,id:'remote-ack',reviewId:'remote',sessionId:'session-two'}];core.reconcileRemote(review.id,pulled);expect(core.getReview(review.id).acknowledgments.map(a=>a.sessionId)).toEqual(['session-one','session-two']);expect(core.getReview(review.id).threads[0]!.id).toBe(thread.id);
});

test('branch relationships reduce saved ancestry across stacks and integrations, including a reviewed base', async () => {
  const {repo, core, git, review: feature} = await setup();
  const save = (baseRef = 'main') => core.addReview({cwd:repo, baseRef, scope:'committed'});
  git('checkout', 'main');
  const main = await save();
  git('checkout', '-b', 'second', 'feature');
  git('commit', '--allow-empty', '-m', 'second');
  const second = await save();
  git('checkout', '-b', 'sibling', 'main');
  git('commit', '--allow-empty', '-m', 'sibling');
  const sibling = await save();
  git('checkout', '-b', 'integration', 'second');
  git('merge', '--no-edit', 'sibling');
  const integration = await save();
  git('branch', '-f', 'second', 'main');
  const checkGraph = async () => {
    const graph = await core.branchRelationships(integration.id);
    expect(graph.verified).toBe(true);
    expect(graph.parents[main.id]).toEqual([]);
    expect(graph.parents[feature.id]).toEqual([main.id]);
    expect(graph.parents[sibling.id]).toEqual([main.id]);
    expect(graph.parents[second.id]).toEqual([feature.id]);
    expect(graph.parents[integration.id]?.sort()).toEqual([second.id, sibling.id].sort());
  };
  await checkGraph();
  await core.updateReview(integration.id, {baseRef:'feature'});
  await checkGraph();
  core.archiveReview(second.id);
  expect((await core.branchRelationships(feature.id)).parents[integration.id]?.sort()).toEqual([feature.id, sibling.id].sort());
  await rm(repo, {recursive:true});
  const offline = await core.branchRelationships(feature.id);
  expect(offline.verified).toBe(false);
  expect(offline.branches.map(b => b.branch)).toContain('integration');
  expect(offline.parents).toEqual({});
});

test('review deletion hides retained history, detaches sync and frees the active review identity', async () => {
  const {core,review,repo} = await setup();
  const snapshot = review.snapshot!;
  const thread = core.addComment(review.id,{subject:'review',snapshotId:snapshot.id,body:'original'});
  await core.submitReview(review.id,{verdict:'comment',snapshotId:snapshot.id,commentIds:[thread.id]});
  core.changeComment(review.id,thread.id,{body:'edited'});
  expect(core.getReview(review.id).threads[0]!.body).toBe('original');
  expect((await core.getFeedback(review.id)).threads[0]!.body).toBe('edited');
  core.configureSync(review.id,{enabled:true,remoteUrl:'https://preflight.example',remoteReviewId:'test',
    producerId:'test',producerGeneration:1,revision:0});
  await core.requestReview(review.id);
  expect(core.listOutbox()).toHaveLength(1);
  core.deleteReview(review.id);
  core.deleteReview(review.id);
  expect(core.listReviews()).toEqual([]);
  expect(core.listOutbox()).toEqual([]);
  expect(() => core.getReview(review.id)).toThrow('review not found');
  expect(() => core.getSnapshot(snapshot.id)).toThrow('snapshot not found');
  expect(() => core.reply(thread.id,{body:'reply'})).toThrow('thread not found');
  expect(core.getEvents().filter(e => e.reviewId === review.id).map(e => e.type)).toEqual(['review.deleted']);
  const retained = core.db.query("SELECT data FROM entities WHERE kind='snapshot' AND id=?").get(snapshot.id) as {data:string};
  expect(JSON.parse(retained.data)).toEqual(snapshot);
  expect((await core.addReview({cwd:repo})).id).not.toBe(review.id);
});

test('comment revisions preserve originals, honor ownership, and merge with sync history', async () => {
  const {core,review,repo} = await setup('working');
  const snapshot = review.snapshot!;
  const thread = core.addComment(review.id,{subject:'review',snapshotId:snapshot.id,body:'Original'});
  const independent = core.addComment(review.id,{subject:'review',snapshotId:snapshot.id,body:'Second'});
  await core.submitReview(review.id,{verdict:'comment',snapshotId:snapshot.id,commentIds:[thread.id,independent.id]});
  const reply = core.reply(thread.id,{body:'My reply'});
  const another = core.reply(thread.id,{body:'Other reply',authorKind:'human',authorName:'Another reviewer'});
  expect(() => core.changeComment(review.id,thread.id,{delete:true},another.id)).toThrow('own comments');
  bind(core,review.id);
  const original = remoteCopy(core,review.id,1);
  core.reconcileRemote(review.id,original);
  await writeFile(join(repo,'hello.ts'),'new snapshot\n');
  await core.captureSnapshot(review.id);
  core.changeComment(review.id,thread.id,{body:'New reply'},reply.id);
  core.changeComment(review.id,thread.id,{delete:true});
  core.changeComment(review.id,independent.id,{delete:true});
  core.changeComment(review.id,independent.id,{delete:true});
  const history=core.getReview(review.id).threads;
  expect(history.find(item=>item.id===independent.id)).toMatchObject({body:'Second',resolved:true});
  expect(history.find(item=>item.id===independent.id)!.revisions).toHaveLength(1);
  const stored = history.find(item=>item.id===thread.id)!;
  expect(stored).toMatchObject({body:'Original',resolved:false});
  expect(stored.replies[0]!.body).toBe('My reply');
  expect((await core.getFeedback(review.id)).threads.find(item=>item.id===thread.id)?.replies[0]?.body).toBe('New reply');
  const pulled = remoteCopy(core,review.id,2);
  core.reconcileRemote(review.id,pulled);
  expect(core.getReview(review.id).threads.find(item=>item.id===thread.id)).toMatchObject({
    revisions:stored.revisions,replies:[{revisions:stored.replies[0]!.revisions},{id:another.id}],
  });
  core.archiveReview(review.id);
  expect(() => core.changeComment(review.id,thread.id,{body:'On archived'})).toThrow('read-only');
});
