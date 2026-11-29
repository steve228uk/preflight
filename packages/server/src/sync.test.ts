import { describe,test,expect } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PreflightCore } from '@preflight/core';
import { HostedStore } from '../../hosted/src/store';
import { startHostedServer } from '../../hosted/src/server';
import { HostedAuth } from '../../hosted/src/auth';
import { Forge } from '../../hosted/src/forge';
import { SyncSender } from './sync';
const databaseUrl=process.env.PREFLIGHT_TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('durable sync sender',()=>{test('uploads opt-in history then pulls hosted feedback without acknowledging it',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'preflight-sync-')),repo=join(dir,'repo');mkdirSync(repo);const git=async(args:string[])=>{const p=Bun.spawn(['git','-C',repo,...args],{stdout:'ignore',stderr:'ignore'});if(await p.exited)throw Error('git failed');};
 const core=new PreflightCore({home:join(dir,'state')}),store=new HostedStore({databaseUrl:databaseUrl!}),ownerId=randomUUID(),repoId=randomUUID();await store.migrate();const actor={ownerId,authorName:'Owner',producerId:'machine'};const remote=await store.createReview(actor,{repository:{provider:'github',id:repoId,fullName:'owner/repo'},branch:'feature',producerId:'machine'});
 const probe=Bun.serve({hostname:'127.0.0.1',port:0,fetch:()=>new Response('')});const port=probe.port!;probe.stop(true);const url=`http://127.0.0.1:${port}`,token='pf_pair_'+randomUUID();
 const auth={getSession:async(req:Request)=>req.headers.get('authorization')===`Bearer ${token}`?{id:'session',ownerId,name:'Owner',provider:'github',accessToken:'secret',authorKind:'human',credentialId:'producer',producerId:'machine'}:null} as unknown as HostedAuth;
 const forge=new Forge((async()=>Response.json({id:repoId,full_name:'owner/repo'})) as unknown as typeof fetch),server=startHostedServer({store,auth,forge,publicUrl:url,secret:'test-secret-at-least-thirty-two-characters',port,hostname:'127.0.0.1'}),sender=new SyncSender(core);
 try{
 await git(['init','-b','main']);await git(['config','user.name','Owner']);await git(['config','user.email','owner@example.com']);writeFileSync(join(repo,'file'),'before\n');await git(['add','.']);await git(['commit','-m','base']);await git(['checkout','-b','feature']);writeFileSync(join(repo,'file'),'after\n');await git(['commit','-am','feature']);const local=await core.addReview({cwd:repo,baseRef:'main'});
 expect(core.listOutbox()).toEqual([]);await sender.configure(local.id,{enabled:true,remoteUrl:url,remoteReviewId:remote.id,producerId:'machine',credential:token});await core.requestReview(local.id);expect(core.listOutbox(local.id)).toHaveLength(1);await sender.send(local.id);expect(core.listOutbox(local.id)).toEqual([]);
 const uploaded=await store.getReview(actor,remote.id);expect(uploaded.snapshot.id).toBe(local.snapshot!.id);await store.submitReview(actor,remote.id,{operationId:randomUUID(),expectedRevision:uploaded.revision,snapshotId:uploaded.snapshot.id,verdict:'request_changes',comments:[{fileKey:uploaded.snapshot.files[0]!.key,side:'new',line:1,body:'Hosted feedback'}]});await sender.send(local.id);
 const feedback=await core.getFeedback(local.id);expect(feedback.threads[0]!.body).toBe('Hosted feedback');expect(feedback.acknowledgments).toEqual([]);expect(core.getSync(local.id)!.revision).toBe(2);
 const binding=await store.setForgeBinding(actor,remote.id,{repository:remote.repository,pullRequestId:9,url:'https://github.com/owner/repo/pull/9'});
 await store.importForgeFeedback(actor,remote.id,{operationId:randomUUID(),expectedRevision:2,commentIds:['github:issue:7']},{binding,comments:[{id:'github:issue:7',body:'Selected external feedback',author:'Reviewer',url:'https://github.com/owner/repo/pull/9#issuecomment-7',createdAt:'2026-11-17T10:00:00Z',source:'github'}]});
 await sender.send(local.id);expect((await core.getFeedback(local.id)).notes[0].body).toContain('Selected external feedback');
 core.addNote(local.id,{body:'Local follow-up'});await sender.send(local.id);expect(core.listOutbox(local.id)).toEqual([]);
 expect((await store.getReview(actor,remote.id)).notes.find((note:any)=>note.externalSource)?.externalSource.commentIds).toEqual(['github:issue:7']);
 await sender.configure(local.id,{enabled:false});expect(core.getSync(local.id)!.enabled).toBe(false);
 }finally{sender.stop();server.stop(true);core.close();await store.close();rmSync(dir,{recursive:true,force:true});}
},15000);});
