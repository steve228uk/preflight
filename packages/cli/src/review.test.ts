import { test,expect } from 'bun:test';
import { mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentReview, type ReviewRegistration } from './review';
test('implicit CLI review follows current branch from worktree subdirectories',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'preflight-cli-review-')),repo=realpathSync(temp),nested=join(repo,'nested');mkdirSync(nested);
 const git=async(args:string[])=>{const process=Bun.spawn(['git','-C',repo,...args],{stdout:'ignore',stderr:'ignore'});if(await process.exited)throw Error('Fixture Git command failed');};
 try{await git(['init','-b','main']);await git(['config','user.name','Tester']);await git(['config','user.email','test@example.com']);writeFileSync(join(repo,'file'),'base');await git(['add','.']);await git(['commit','-m','base']);
 const reviews:ReviewRegistration[]=[{id:'review-feature',repoPath:repo,branch:'feature',status:'open'},{id:'review-main',repoPath:repo,branch:'main',status:'open'}];const listReviews=async()=>reviews;
 expect(await currentReview(undefined,{cwd:repo,listReviews})).toBe('review-main');
 expect(await currentReview(undefined,{cwd:nested,listReviews})).toBe('review-main');
 await git(['checkout','-b','feature']);expect(await currentReview(undefined,{cwd:nested,listReviews})).toBe('review-feature');
 await git(['checkout','-b','unregistered']);await expect(currentReview(undefined,{cwd:nested,listReviews})).rejects.toThrow('No registered review');
 expect(await currentReview('explicit-review',{cwd:nested,listReviews:async()=>{throw Error('must not load');}})).toBe('explicit-review');
 }finally{rmSync(temp,{recursive:true,force:true});}
});
