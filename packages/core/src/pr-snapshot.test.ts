import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PreflightCore, type BitbucketReviewInput } from './index';
import { parsePullRequestPatch } from './pr-patch';

const patch = [
  'diff --git a/src/old name.ts b/src/new name.ts',
  'similarity index 65%', 'rename from src/old name.ts', 'rename to src/new name.ts',
  '--- a/src/old name.ts', '+++ b/src/new name.ts',
  '@@ -10,2 +13,2 @@ change', ' context', '-before', '+after',
  '@@ -30 +33 @@ distant', '-old', '+new', '\\ No newline at end of file',
  'diff --git a/assets/logo.png b/assets/logo.png','new file mode 100644',
  'Binary files /dev/null and b/assets/logo.png differ','',
].join('\n');
const pr: BitbucketReviewInput = {
  url:'https://bitbucket.org/studio/desk/pull-requests/4',repository:'studio/desk',number:4,title:'Change toolbar',description:'PR description',
  author:'Author',state:'OPEN',draft:false,reviewers:['Reviewer'],source:{repository:'fork/desk',branch:'work/toolbar',commit:'a'.repeat(40)},
  destination:{repository:'studio/desk',branch:'main',commit:'b'.repeat(40)},diff:patch,
};

test('Bitbucket imports persist exact snapshots, private anchored discussion and offline submissions', async () => {
  const home = mkdtempSync(join(tmpdir(),'preflight-pr-import-'));
  let core = new PreflightCore({home});
  try {
    const imported = core.importBitbucketPullRequest(pr,null);
    const snapshot = imported.snapshot!;
    expect(imported).toMatchObject({repoPath:'',scope:'committed',branch:'work/toolbar',baseRef:'main',source:{kind:'bitbucket',repository:'studio/desk'}});
    expect(snapshot).toMatchObject({head:pr.source.commit,base:pr.destination.commit,source:{source:{repository:'fork/desk'}}});
    expect(snapshot.files[0]).toMatchObject({oldPath:'src/old name.ts',path:'src/new name.ts',status:'R'});
    expect(snapshot.files[0]!.lines.map(l=>[l.side,l.line])).toEqual([['old',10],['new',13],['old',11],['new',14],['old',30],['new',33]]);
    expect(snapshot.files[1]).toMatchObject({binary:true,status:'A',lines:[]});
    const anchor = {snapshotId:snapshot.id,fileKey:snapshot.files[0]!.key,side:'new' as const,line:14,body:'Review this'};
    expect(()=>core.addComment(imported.id,{...anchor,line:15})).toThrow('absent');
    const thread = core.addComment(imported.id,anchor);
    expect((await core.getFeedback(imported.id)).threads).toHaveLength(0);
    core.setSummary(imported.id,{body:'Attention points',snapshotId:snapshot.id});
    const requested = await core.requestReview(imported.id);
    expect(requested).toMatchObject({snapshotId:snapshot.id,outboxId:null});
    await core.submitReview(imported.id,{snapshotId:snapshot.id,verdict:'request_changes',commentIds:[thread.id]});
    expect(core.reply(thread.id,{body:'Addressed',authorKind:'agent',authorName:'Agent'}).authorName).toBe('Agent');
    const v1 = core.bitbucketReviewVersion(pr.url);
    expect(core.importBitbucketPullRequest(pr,null).latestSnapshotId).toBe(snapshot.id);
    expect(core.listSnapshots(imported.id)).toHaveLength(1);
    const metaOnly = core.importBitbucketPullRequest({...pr,title:'New title',state:'MERGED'},v1);
    expect(metaOnly.latestSnapshotId).toBe(snapshot.id);
    expect(metaOnly.source?.state).toBe('MERGED');
    expect(metaOnly.snapshot?.source?.state).toBe('OPEN');
    expect(core.importBitbucketPullRequest(pr,v1).source?.state).toBe('MERGED');
    const changed = core.importBitbucketPullRequest({...pr,source:{...pr.source,commit:'c'.repeat(40)}},core.bitbucketReviewVersion(pr.url));
    expect(changed.latestSnapshotId).not.toBe(snapshot.id);
    expect(core.listSnapshotMetadata(imported.id)).toEqual([snapshot, changed.snapshot!].map(item => ({
      ...item, files:item.files.map(({key,path}) => ({key,path})),
    })));
    expect(changed.threads[0]?.outdated).toBe(true);
    expect(changed).toMatchObject({summary:'Attention points',summarySnapshotId:snapshot.id});
    expect(await core.getFeedback(imported.id)).toMatchObject({summarySnapshotId:snapshot.id});
    expect(() => core.setSummary(imported.id,{body:'Stale update',snapshotId:snapshot.id})).toThrow('snapshot changed');
    expect(core.setSummary(imported.id,{body:'Updated summary'})).toEqual({body:'Updated summary',summarySnapshotId:changed.latestSnapshotId});
    expect(await core.getFeedback(imported.id)).toMatchObject({summary:'Updated summary',summarySnapshotId:changed.latestSnapshotId});
    core.setSummary(imported.id,{body:''});
    expect(core.getReview(imported.id)).toMatchObject({summary:'',summarySnapshotId:null});
    expect(()=>core.importBitbucketPullRequest(pr,v1)).toThrow('changed during import');
    await expect(core.submitReview(imported.id,{snapshotId:snapshot.id,verdict:'approve'})).rejects.toThrow('snapshot changed');
    expect(await core.checkReview(imported.id)).toMatchObject({ok:false,status:'no_checkout'});
    await expect(core.captureSnapshot(imported.id)).rejects.toThrow('Bitbucket');
    await expect(core.updateReview(imported.id,{baseRef:'master'})).rejects.toThrow('Bitbucket');
    expect(()=>core.configureSync(imported.id,{enabled:true} as any)).toThrow('synchronization');
    core.close();
    core = new PreflightCore({home});
    expect(core.getReview(imported.id).latestSnapshotId).toBe(changed.latestSnapshotId);
    expect(core.getSnapshot(snapshot.id)).toEqual(snapshot);
    const v2 = core.bitbucketReviewVersion(pr.url);
    core.archiveReview(imported.id);
    expect(()=>core.importBitbucketPullRequest(pr,v2)).toThrow('changed during import');
    expect(core.bitbucketReviewVersion(pr.url)).toBeNull();
  } finally { core.close(); rmSync(home,{recursive:true,force:true}); }
});

test('PR patches handle quoted paths, deletion, empty files and reject truncated or unanchorable input', () => {
  const withQuoted = String.raw`diff --git "a/h\303\251llo.txt" "b/h\303\251llo.txt"
deleted file mode 100644
--- "a/h\303\251llo.txt"
+++ /dev/null
@@ -1 +0,0 @@
-bye
`;
  expect(parsePullRequestPatch(withQuoted)[0]).toMatchObject({path:'héllo.txt',status:'D',lines:[{side:'old',line:1,text:'bye'}]});
  expect(parsePullRequestPatch('diff --git a/empty b/empty\nnew file mode 100644\n')[0]).toMatchObject({path:'empty',status:'A',lines:[]});
  expect(parsePullRequestPatch('')).toEqual([]);
  for (const bad of ['patch truncated', 'diff --git a/f b/f\n@@ -1,4 +1,2 @@\n missing\n', 'diff --git a/f b/f\n@@@ invalid\n', patch+patch]) {
    expect(()=>parsePullRequestPatch(bad)).toThrow();
  }
});
