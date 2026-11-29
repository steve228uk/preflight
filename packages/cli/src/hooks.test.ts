import { test, expect } from 'bun:test';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hookWithTimeout } from './hooks';
test('unregistered and recursive hooks are no-ops and create no state',async()=>{const dir=mkdtempSync(join(tmpdir(),'preflight-hook-'));try{expect(await hookWithTimeout('pre-tool',{cwd:dir,tool_input:{command:'git push'}},dir)).toEqual({});expect(await hookWithTimeout('stop',{stop_hook_active:true},dir)).toEqual({});expect(existsSync(join(dir,'preflight.sqlite'))).toBe(false);}finally{rmSync(dir,{recursive:true,force:true});}});
import { pushDirectories } from './hooks';
import { PreflightCore } from '@preflight/core';
import { writeFileSync, mkdirSync } from 'node:fs';
test('push scanner recognizes git commands and -C without quoted false positives',()=>{
 expect(pushDirectories('echo "git push"','/tmp')).toEqual([]);
 expect(pushDirectories("printf '%s' 'git push'; git -C '/tmp/other repo' push origin main",'/tmp')).toEqual(['/tmp/other repo']);
 expect(pushDirectories('git status && git push','/tmp')).toEqual(['/tmp']);
});
test('stop scopes to current branch and ignores acknowledged feedback and recursion',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'preflight-hooks-')),repo=join(dir,'repo'),home=join(dir,'state');mkdirSync(repo);const git=async(args:string[])=>{const proc=Bun.spawn(['git','-C',repo,...args],{stdout:'ignore',stderr:'ignore'});if(await proc.exited)throw Error('git failed');};
 let core:PreflightCore|undefined;
 try{await git(['init','-b','main']);await git(['config','user.name','Tester']);await git(['config','user.email','test@example.com']);writeFileSync(join(repo,'file'),'base\n');await git(['add','.']);await git(['commit','-m','base']);await git(['checkout','-b','feature']);writeFileSync(join(repo,'file'),'change\n');await git(['commit','-am','change']);mkdirSync(join(repo,'nested'));
 core=new PreflightCore({home});const review=await core.addReview({cwd:repo,baseRef:'main'});const submission=await core.submitReview(review.id,{snapshotId:review.snapshot!.id,verdict:'request_changes'});
 expect((await hookWithTimeout('stop',{cwd:join(repo,'nested')},home) as any).decision).toBe('block');expect(await hookWithTimeout('stop',{cwd:repo,stop_hook_active:true},home)).toEqual({});
 expect((await hookWithTimeout('session-start',{cwd:repo},home) as any).hookSpecificOutput.additionalContext).toContain(review.id);
 await git(['checkout','main']);expect(await hookWithTimeout('stop',{cwd:repo},home)).toEqual({});await git(['checkout','feature']);core.ackFeedback(review.id,{submissionIds:[submission.id]},{authorKind:'agent',authorName:'Preflight CLI'});expect(await hookWithTimeout('stop',{cwd:repo},home)).toEqual({});expect((await hookWithTimeout('stop',{cwd:repo,session_id:'other-chat'},home) as any).decision).toBe('block');
 }finally{core?.close();rmSync(dir,{recursive:true,force:true});}
});
