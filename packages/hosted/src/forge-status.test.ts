import {test,expect} from 'bun:test';
import {Forge} from './forge';
import {forgeStatus,linkPullRequest,parsePullRequestUrl} from './forge-status';
for(const provider of ['github','bitbucket'] as const){
 const repository={provider,id:'123',fullName:'owner/repo'},user={provider,ownerId:provider+':42',name:'Owner',accessToken:'token'},binding={repository,pullRequestId:7,url:`https://${provider==='github'?'github.com/owner/repo/pull/7':'bitbucket.org/owner/repo/pull-requests/7'}`},review={repository,branch:'feature',snapshot:{head:'abc',scope:'committed'}};
 const pr=()=>provider==='github'?{title:'PR',state:'open',mergeable:true,mergeable_state:'clean',head:{repo:{id:123},ref:'feature',sha:'abc'},base:{repo:{id:123},ref:'main'},requested_reviewers:[{id:3,login:'Pending'}]}:{title:'PR',state:'OPEN',source:{repository:{uuid:'123'},branch:{name:'feature'},commit:{hash:'abc'}},destination:{repository:{uuid:'123'},branch:{name:'main'}},participants:[{user:{uuid:'3',display_name:'Approved'},approved:true}],reviewers:[]};
 test(provider+' links exact source and rejects branch/head mismatch',async()=>{
  let value:any=pr();const forge=new Forge(async input=>Response.json(new URL(String(input)).pathname.endsWith('/owner/repo')?provider==='github'?{id:123,full_name:'owner/repo'}:{uuid:'123',full_name:'owner/repo'}:value));
  expect(await linkPullRequest(forge,user,review,binding.url)).toEqual(binding);
  if(provider==='github')value.head.ref='other';else value.source.branch.name='other';
  await expect(linkPullRequest(forge,user,review,binding.url)).rejects.toThrow('source repository or branch');
  value=pr();if(provider==='github')value.head.sha='different';else value.source.commit.hash='different';
  await expect(linkPullRequest(forge,user,review,binding.url)).rejects.toThrow('HEAD differs');
 });
 test(provider+' missing permissions keep readiness unknown',async()=>{
  const forge=new Forge(async input=>{const path=new URL(String(input)).pathname;
   if(path.endsWith('/owner/repo'))return Response.json(provider==='github'?{id:123,full_name:'owner/repo'}:{uuid:'123',full_name:'owner/repo'});
   if(path.endsWith('/7'))return Response.json(pr());return new Response('',{status:403});
  });
  const result=await forgeStatus(forge,user,binding,review);expect(result.canMerge).toBeNull();expect(result.checks).toHaveLength(0);expect(result.gates.some(g=>g.state==='unknown')).toBe(true);
  const working=await forgeStatus(forge,user,binding,{...review,snapshot:{head:'abc',scope:'working'}});expect(working.gates.find(g=>g.label==='Saved snapshot matches PR HEAD')?.state).toBe('unknown');
 });
 test(provider+' normalizes checks, approvals and blocking provider gates',async()=>{
  let blocked=false;const forge=new Forge(async input=>{const path=new URL(String(input)).pathname;
   if(path.endsWith('/owner/repo'))return Response.json(provider==='github'?{id:123,full_name:'owner/repo'}:{uuid:'123',full_name:'owner/repo'});
   if(path.endsWith('/7'))return Response.json({...pr(),...(provider==='github'?{mergeable:!blocked,mergeable_state:blocked?'dirty':'clean'}:{})});
   if(path.endsWith('/check-runs'))return Response.json({check_runs:[{id:1,name:'CI',status:'completed',conclusion:'failure',app:{id:99}}]});
   if(path.includes('/rules/'))return Response.json([{type:'required_status_checks',parameters:{required_status_checks:[{context:'CI',integration_id:1}]}}]);
   if(path.endsWith('/reviews'))return Response.json([{user:{id:2,login:'Approved'},state:'APPROVED',submitted_at:'2026-11-17'}]);
   if(path.endsWith('/mergeability/checks'))return Response.json({values:[{type:'git_mergeability_check',status:blocked?'FAILED':'PASSED',blocking:blocked,reason:blocked?'conflicts':'clean'}]});
   return Response.json(provider==='github'?[]:{values:[{key:'ci',name:'CI',state:'FAILED'}]});
  });
  const result=await forgeStatus(forge,user,binding,review);expect(result.canMerge).toBeNull();expect(result.checks[0]!.state).toBe('failure');expect(result.reviewers.some(r=>r.state==='approved')).toBe(true);
  if(provider==='github')expect(result.gates.find(g=>g.label==='Required check: CI')?.state).toBe('unknown');
  blocked=true;const failed=await forgeStatus(forge,user,binding,review);expect(failed.canMerge).toBe(false);expect(failed.pullRequest.mergeability).toBe('conflicts');
 });
}
test('PR URL validation',()=>{for(const url of ['https://evil.example/o/r/pull/1','https://github.com@evil.example/o/r/pull/1','https://github.com/o/r/pull/1/evil','https://github.com/o%2Fr/r/pull/1','http://github.com/o/r/pull/1'])expect(()=>parsePullRequestUrl(url)).toThrow();});
