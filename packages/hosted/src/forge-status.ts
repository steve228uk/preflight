import {Forge,type ForgeUser} from './forge';
import {HostedError,type Repository} from './store';
export type ForgeBinding={repository:Repository;pullRequestId:number;url:string};
export type Gate={label:string;state:'pass'|'fail'|'pending'|'unknown';detail?:string};
export type Check={id:string;name:string;state:'pending'|'success'|'failure'|'neutral'|'unknown';url?:string};
export const capabilities=(provider:string)=>({reply:true,comment:true,reactions:provider==='github'});
export function parsePullRequestUrl(value:unknown){
 let url:URL;try{url=new URL(String(value));}catch{throw new HostedError('Enter a GitHub or Bitbucket pull request URL');}
 if(url.protocol!=='https:'||url.username||url.password||url.port)throw new HostedError('Use a public GitHub or Bitbucket HTTPS pull request URL');
 const provider=url.hostname==='github.com'?'github':url.hostname==='bitbucket.org'?'bitbucket':null;
 const match=(provider==='github'?/^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/:/^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)\/?$/).exec(url.pathname);
 if(!provider||!match||!Number.isSafeInteger(Number(match[3]))||Number(match[3])<1)throw new HostedError('Enter a GitHub or Bitbucket pull request URL');
 const fullName=decodeURIComponent(match[1]!)+'/'+decodeURIComponent(match[2]!);if(!/^[^/\s?#]+\/[^/\s?#]+$/.test(fullName))throw new HostedError('Invalid repository name');
 return {provider,fullName,pullRequestId:Number(match[3]),url:`https://${url.hostname}/${match[1]}/${match[2]}/${provider==='github'?'pull':'pull-requests'}/${Number(match[3])}`} as const;
}
export async function pages(forge:Forge,user:ForgeUser,path:string,field?:string,limit=20){
 const result:any[]=[];let next:string|undefined=path;const deadline=Date.now()+25000;
 for(let page=0;next&&page<limit;page++){if(Date.now()>deadline)throw new HostedError('Provider pagination timed out; retry later',504);const response=await forge.request(user,next);const values=field?response.data[field]:Array.isArray(response.data)?response.data:response.data.values;
 if(!Array.isArray(values))throw new HostedError('Provider returned an invalid collection',502);result.push(...values);if(result.length>2000)throw new HostedError('Provider collection exceeds the limit',413);next=response.next;}
 if(next)throw new HostedError('Provider pagination exceeds the limit',413);return result;
}
export async function boundPullRequest(forge:Forge,user:ForgeUser,binding:ForgeBinding,review?:any){
 await forge.repository(user,binding.repository,{fresh:true});const {data:pr}=await forge.request(user,forge.prPath(user,binding.repository)+'/'+binding.pullRequestId);
 const source=user.provider==='github'?pr.head?.repo?.id:pr.source?.repository?.uuid,target=user.provider==='github'?pr.base?.repo?.id:pr.destination?.repository?.uuid,branch=user.provider==='github'?pr.head?.ref:pr.source?.branch?.name;
 if(String(target)!==binding.repository.id||review&&(String(source)!==review.repository.id||branch!==review.branch))throw new HostedError('Pull request source repository or branch does not match this review',409);
 return pr;
}
export async function linkPullRequest(forge:Forge,user:ForgeUser,review:any,url:unknown):Promise<ForgeBinding>{
 const parsed=parsePullRequestUrl(url);if(parsed.provider!==user.provider||parsed.provider!==review.repository.provider)throw new HostedError('Sign in with the review repository provider',403);
 const repository=await forge.resolve(user,parsed.fullName),binding={repository,pullRequestId:parsed.pullRequestId,url:parsed.url};const pr=await boundPullRequest(forge,user,binding,review);
 const head=user.provider==='github'?pr.head?.sha:pr.source?.commit?.hash;
 if(review.snapshot?.head&&head!==review.snapshot.head)throw new HostedError('The pull request HEAD differs from the saved snapshot. Push or capture the intended commit before linking.',409);
 return binding;
}
const safeUrl=(url:unknown)=>{try{const value=new URL(String(url));return value.protocol==='https:'&&!value.username&&!value.password?value.href:undefined;}catch{return undefined;}};
const checkState=(state:unknown):Check['state']=>({success:'success',SUCCESSFUL:'success',failure:'failure',error:'failure',FAILED:'failure',STOPPED:'failure',pending:'pending',INPROGRESS:'pending',queued:'pending',in_progress:'pending',neutral:'neutral',skipped:'neutral',cancelled:'failure',timed_out:'failure',action_required:'failure',stale:'failure'} as Record<string,Check['state']>)[String(state)]||'unknown';
export async function forgeStatus(forge:Forge,user:ForgeUser,binding:ForgeBinding,review:any){
 const pr=await boundPullRequest(forge,user,binding,review),github=user.provider==='github',path=forge.path(binding.repository),root=forge.prPath(user,binding.repository)+'/'+binding.pullRequestId;
 const head=String(github?pr.head?.sha:pr.source?.commit?.hash),base=String(github?pr.base?.ref:pr.destination?.branch?.name),open=github?pr.state==='open':pr.state==='OPEN';
 const gates:Gate[]=[{label:'Pull request open',state:open?'pass':'fail'},{label:'Ready for review',state:pr.draft?'fail':'pass'}];
 if(review.snapshot?.head)gates.push({label:'Saved snapshot matches PR HEAD',state:review.snapshot.scope!=='committed'?'unknown':review.snapshot.head===head?'pass':'fail',detail:review.snapshot.scope!=='committed'?'This snapshot includes working changes that the pull request does not contain.':review.snapshot.head===head?'The saved commit matches the pull request.':'The pull request has changed since this saved review.'});
 const checks:Check[]=[],reviewers:any[]=[];let mergeability:'mergeable'|'conflicts'|'unknown'='unknown',blocked=!open||!!pr.draft;
 const optional=async<T>(label:string,work:()=>Promise<T>):Promise<T|undefined>=>{try{return await work();}catch(error:any){if(error.status===429)throw error;gates.push({label,state:'unknown',detail:'The provider did not return this information. Check repository permissions or retry.'});return undefined;}};
 if(github){
  mergeability=pr.mergeable===true?'mergeable':pr.mergeable===false?'conflicts':'unknown';gates.push({label:'Merge conflicts',state:pr.mergeable===true?'pass':pr.mergeable===false?'fail':'unknown'});
  blocked ||= pr.mergeable===false||['blocked','dirty','behind','draft'].includes(pr.mergeable_state);
  const [runs,statuses,reviews,rules]=await Promise.all([
   optional('Check runs',()=>pages(forge,user,`/repos/${path}/commits/${encodeURIComponent(head)}/check-runs?per_page=100`,'check_runs')),
   optional('Commit statuses',()=>pages(forge,user,`/repos/${path}/commits/${encodeURIComponent(head)}/statuses?per_page=100`)),
   optional('Reviewer decisions',()=>pages(forge,user,root+'/reviews?per_page=100')),
   optional('Active branch rules',()=>pages(forge,user,`/repos/${path}/rules/branches/${encodeURIComponent(base)}?per_page=100`))
  ]);
  for(const run of runs||[])checks.push({id:'check:'+run.id,name:String(run.name),state:checkState(run.status==='completed'?run.conclusion:run.status),url:safeUrl(run.html_url)});
  const contexts=new Set<string>();for(const status of statuses||[]){if(contexts.has(status.context))continue;contexts.add(status.context);checks.push({id:'status:'+status.id,name:String(status.context),state:checkState(status.state),url:safeUrl(status.target_url)});}
  const people=new Map<string,any>();for(const r of [...reviews||[]].sort((a,b)=>String(a.submitted_at).localeCompare(String(b.submitted_at)))){if(r.state==='PENDING'||!r.user)continue;const id=String(r.user.id),previous=people.get(id),state=r.state==='APPROVED'?'approved':r.state==='CHANGES_REQUESTED'?'changes_requested':r.state==='DISMISSED'?'pending':'commented';if(state==='commented'&&previous&&['approved','changes_requested'].includes(previous.state))continue;people.set(id,{id,name:r.user.login,state,url:safeUrl(r.html_url),commit:r.commit_id});}
  for(const r of pr.requested_reviewers||[])people.set(String(r.id),{id:String(r.id),name:r.login,state:'pending'});for(const team of pr.requested_teams||[])people.set('team:'+team.id,{id:'team:'+team.id,name:team.name||team.slug,state:'pending'});reviewers.push(...people.values());
  for(const rule of rules||[]){
   if(rule.type==='required_status_checks'){for(const required of rule.parameters?.required_status_checks||[]){const matches=checks.filter(c=>c.name===required.context);gates.push({label:`Required check: ${required.context}`,state:'unknown',detail:matches.some(c=>c.state==='success')?'A successful result is visible; GitHub remains authoritative for the required integration and merge commit.':'The required result has not been verified.'});}}
   else if(rule.type==='pull_request'){const count=rule.parameters?.required_approving_review_count;if(Number.isInteger(count))gates.push({label:`Required approvals: ${count}`,state:'unknown',detail:`${reviewers.filter(r=>r.state==='approved').length} approval decisions are visible. Code-owner, dismissal, and latest-push rules still apply.`});}
   else gates.push({label:`Branch rule: ${String(rule.type).replaceAll('_',' ')}`,state:'unknown',detail:'GitHub evaluates this rule when merging.'});
  }
  // REST PR flags do not expose every effective ruleset, classic protection, or merge queue gate.
  gates.push({label:'Required merge gates',state:['blocked','dirty','behind','draft'].includes(pr.mergeable_state)?'fail':'unknown',detail:pr.mergeable_state?`GitHub merge state: ${pr.mergeable_state}. Complete required gates are not exposed by this response.`:'GitHub has not returned its complete required gate state.'});
 }else{
  const [statuses,mergeChecks]=await Promise.all([optional('Build statuses',()=>pages(forge,user,root+'/statuses?pagelen=100')),optional('Required merge gates',()=>pages(forge,user,root+'/mergeability/checks'))]);
  for(const status of statuses||[])checks.push({id:String(status.key||status.uuid),name:String(status.name||status.key),state:checkState(status.state),url:safeUrl(status.url)});
  const people=new Map<string,any>();for(const reviewer of pr.reviewers||[])people.set(String(reviewer.uuid),{id:String(reviewer.uuid),name:reviewer.display_name||reviewer.nickname,state:'pending'});for(const participant of pr.participants||[]){if(!participant.user||participant.role==='AUTHOR')continue;const id=String(participant.user.uuid);people.set(id,{id,name:participant.user.display_name||participant.user.nickname,state:participant.approved||participant.state==='approved'?'approved':participant.state==='changes_requested'?'changes_requested':participant.participated_on?'commented':'pending'});}reviewers.push(...people.values());
  for(const check of mergeChecks||[]){blocked ||= check.blocking===true;const state:Gate['state']=check.blocking===true?'fail':check.status==='PASSED'?'pass':check.status==='FAILED'?'fail':['PENDING','IN_PROGRESS','RUNNING'].includes(check.status)?'pending':'unknown';gates.push({label:String(check.name||check.check?.kind||check.type||'Merge check').replaceAll('_',' '),state,detail:typeof check.message==='string'?check.message:check.required?'Required by repository policy':undefined});if(check.type==='git_mergeability_check')mergeability=check.status==='PASSED'?'mergeable':check.reason==='conflicts'?'conflicts':'unknown';}
  if(!mergeChecks?.length)gates.push({label:'Required merge gates',state:'unknown',detail:'No merge checks were returned.'});
  // Bitbucket documents that dependency-merge requirements are excluded from this simulation.
  gates.push({label:'Other merge requirements',state:'unknown',detail:'Bitbucket does not evaluate dependency-merge requirements until a merge attempt.'});
 }
 return {binding,pullRequest:{title:String(pr.title||''),url:binding.url,state:github?(pr.merged?'merged':pr.state):String(pr.state).toLowerCase(),draft:!!pr.draft,head,base,mergeability,...(github?{mergeState:pr.mergeable_state}: {})},checks,reviewers,gates,canMerge:blocked?false:null,capabilities:capabilities(user.provider)};
}
