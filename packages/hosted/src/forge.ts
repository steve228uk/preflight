import { version } from '../package.json';
import type {Repository} from './store';
import {HostedError} from './store';
export type Fetcher=(...args:Parameters<typeof fetch>)=>ReturnType<typeof fetch>;
export type ForgeUser={ownerId:string;provider:'github'|'bitbucket';accessToken:string;name:string};
export type PullRequestPlan={repository:Repository;sourceRepository:Repository;branch:string;base:string;head:string;mergeBase:string;summary:string;title:string;pullRequestId?:number};
const START='<!-- preflight:start -->', END='<!-- preflight:end -->';
export function descriptionWithHistory(previous:string,summary:string,url:string,operationId:string){
 if(!/^[\w-]{1,200}$/.test(operationId))throw new HostedError('Invalid publication operation ID');
 const block=`${START}\n${summary.replaceAll('<!-- preflight:', '&lt;!-- preflight:')}\n\n[Preflight review history](${url})\n<!-- preflight:${operationId} -->\n${END}`;
 const start=previous.indexOf(START),end=previous.indexOf(END,start);
 if(start>=0&&end>=start)return previous.slice(0,start)+block+previous.slice(end+END.length);
 return previous+(previous?'\n\n':'')+block;
}
export class Forge {
 private cache=new Map<string,{at:number;repository:Repository}>();
 constructor(private transport:Fetcher=fetch,private clock=()=>Date.now()){}
 private origin(user:ForgeUser){return user.provider==='github'?'https://api.github.com':'https://api.bitbucket.org';}
 path(repo:Repository){if(!/^[^/\s?#]+\/[^/\s?#]+$/.test(repo.fullName))throw new HostedError('Invalid repository name');return repo.fullName.split('/').map(encodeURIComponent).join('/');}
 async request(user:ForgeUser,path:string,method='GET',body?:unknown){
  const origin=this.origin(user),url=path.startsWith('https:')?new URL(path):new URL((user.provider==='bitbucket'?'/2.0':'')+path,origin);
  if(url.origin!==origin||url.username||url.password)throw new HostedError('Invalid provider pagination URL',502);
  const response=await this.transport(url.toString(),{method,headers:{Authorization:`Bearer ${user.accessToken}`,Accept:'application/json','Content-Type':'application/json','User-Agent':'Preflight/' + version,...(user.provider==='github'?{'X-GitHub-Api-Version':'2022-11-28'}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000),redirect:'error'}).catch(()=>{throw new HostedError('Provider request timed out or disconnected. Retry with the same operation.',504);});
  if(!response.ok){const error=new HostedError(response.status===429?'Provider rate limit reached; retry later':[401,403,404].includes(response.status)?'Repository access could not be verified':'Forge request failed',response.status===429?429:[401,403,404].includes(response.status)?403:502);Object.assign(error,{providerStatus:response.status});throw error;}
  if(response.status===204)return {data:null,next:undefined};
  const chunks:Uint8Array[]=[];let size=0;const reader=response.body?.getReader();if(reader)for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>5*1024*1024){await reader.cancel();throw new HostedError('Provider response exceeds the size limit',413);}chunks.push(part.value);}let data:any;try{data=JSON.parse(Buffer.concat(chunks).toString());}catch{throw new HostedError('Provider returned an invalid response',502);}const next=user.provider==='github'?/<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link')||'')?.[1]:data.next;
  return {data,next};
 }
 async resolve(user:ForgeUser,fullName:string):Promise<Repository>{
  const candidate:Repository={provider:user.provider,id:'',fullName};
  const {data}=await this.request(user,`${user.provider==='github'?'/repos/':'/repositories/'}${this.path(candidate)}`);
  const id=user.provider==='github'?data.id:data.uuid;
  if((typeof id!=='string'&&typeof id!=='number')||typeof data.full_name!=='string')throw new HostedError('Provider returned no repository identity',502);
  return {provider:user.provider,id:String(id),fullName:data.full_name};
 }
 async repository(user:ForgeUser,repository:Repository,{fresh=false}={}){
  if(user.provider!==repository.provider)throw new HostedError('Sign in with the repository provider',403);
  const key=`${user.ownerId}:${repository.provider}:${repository.id}:${repository.fullName}`,cached=this.cache.get(key);if(!fresh&&cached&&this.clock()-cached.at<30000)return cached.repository;
  this.cache.delete(key);const {data}=await this.request(user,`${user.provider==='github'?'/repos/':'/repositories/'}${this.path(repository)}`);const canonical:Repository={provider:user.provider,id:String(user.provider==='github'?data.id:data.uuid),fullName:data.full_name};
  if(canonical.id!==repository.id)throw new HostedError('Repository identity changed',403);this.cache.set(key,{at:this.clock(),repository:canonical});return canonical;
 }
 async branchHead(user:ForgeUser,repository:Repository,branch:string){if(!branch||branch.length>300)throw new HostedError('Invalid branch');await this.repository(user,repository,{fresh:true});const {data}=await this.request(user,user.provider==='github'?`/repos/${this.path(repository)}/git/ref/heads/${encodeURIComponent(branch)}`:`/repositories/${this.path(repository)}/refs/branches/${encodeURIComponent(branch)}`);return String(user.provider==='github'?data.object?.sha:data.target?.hash);}
 private matches(user:ForgeUser,pr:any,plan:PullRequestPlan){
  return user.provider==='github'?String(pr.head?.repo?.id)===plan.sourceRepository.id&&String(pr.base?.repo?.id)===plan.repository.id&&pr.head?.sha===plan.head&&pr.head?.ref===plan.branch&&pr.base?.ref===plan.base:String(pr.source?.repository?.uuid)===plan.sourceRepository.id&&String(pr.destination?.repository?.uuid)===plan.repository.id&&pr.source?.commit?.hash===plan.head&&pr.source?.branch?.name===plan.branch&&pr.destination?.branch?.name===plan.base;
 }
 async validate(user:ForgeUser,plan:PullRequestPlan){
  if(!plan.base||!plan.title||!plan.mergeBase||typeof plan.summary!=='string')throw new HostedError('Base branch, merge base, title and summary are required');
  await this.repository(user,plan.repository,{fresh:true});if(await this.branchHead(user,plan.sourceRepository,plan.branch)!==plan.head)throw new HostedError('Push the exact reviewed commit before publishing; Preflight never pushes code',409);
  const targetHead=await this.branchHead(user,plan.repository,plan.base);
  const comparison=user.provider==='github'?`/repos/${this.path(plan.repository)}/compare/${encodeURIComponent(targetHead)}...${encodeURIComponent(plan.sourceRepository.id===plan.repository.id?plan.head:plan.sourceRepository.fullName.split('/')[0]+':'+plan.head)}`:`/repositories/${this.path(plan.sourceRepository)}/merge-base/${encodeURIComponent(targetHead+'..'+plan.head)}`;
  const {data}=await this.request(user,comparison);if(String(user.provider==='github'?data.merge_base_commit?.sha:data.hash)!==plan.mergeBase)throw new HostedError('The target branch changes the reviewed merge base. Capture and review again.',409);
  if(plan.pullRequestId){const {data:pr}=await this.request(user,this.prPath(user,plan.repository)+'/'+plan.pullRequestId);if(!this.matches(user,pr,plan))throw new HostedError('Pull request does not match the reviewed source, target and commit',409);return pr;}return null;
 }
 prPath(user:ForgeUser,repository:Repository){return user.provider==='github'?`/repos/${this.path(repository)}/pulls`:`/repositories/${this.path(repository)}/pullrequests`;}
 private async findExisting(user:ForgeUser,plan:PullRequestPlan,marker:string){
  const query=user.provider==='github'?new URLSearchParams({state:'all',head:plan.sourceRepository.fullName.split('/')[0]+':'+plan.branch,base:plan.base,per_page:'100'}):new URLSearchParams({q:'source.branch.name='+JSON.stringify(plan.branch),pagelen:'100'});
  if(user.provider==='bitbucket')for(const state of ['OPEN','MERGED','DECLINED'])query.append('state',state);
  let next:string|undefined=this.prPath(user,plan.repository)+'?'+query;
  for(let page=0;next&&page<100;page++){
   const result=await this.request(user,next);for(const pr of (Array.isArray(result.data)?result.data:result.data.values||[])){
    const body=String(user.provider==='github'?pr.body||'':pr.description||'');const open=user.provider==='github'?pr.state==='open':pr.state==='OPEN';
    if(this.matches(user,pr,plan)&&(body.includes(marker)||open))return pr;
   }next=result.next;
  }if(next)throw new HostedError('Pull request search exceeded its pagination limit',503);return null;
 }
 async publish(user:ForgeUser,plan:PullRequestPlan,publicationUrl:string,operationId:string){
  let existing=await this.validate(user,plan);const marker=`<!-- preflight:${operationId} -->`;existing??=await this.findExisting(user,plan,marker);
  if(existing){
   const id=user.provider==='github'?existing.number:existing.id;
   // Refetch before updating so unrelated description edits made since the list are preserved.
   const {data:current}=await this.request(user,this.prPath(user,plan.repository)+'/'+id);
   if(!this.matches(user,current,plan))throw new HostedError('Pull request changed before publication',409);
   const previous=String(user.provider==='github'?current.body||'':current.description||'');
   if(!previous.includes(marker)){const body=descriptionWithHistory(previous,plan.summary,publicationUrl,operationId);await this.request(user,this.prPath(user,plan.repository)+'/'+id,user.provider==='github'?'PATCH':'PUT',user.provider==='github'?{body}:{description:body});}
   return {id,url:user.provider==='github'?current.html_url:current.links?.html?.href,created:false};
  }
  const body=descriptionWithHistory('',plan.summary,publicationUrl,operationId),sourceOwner=plan.sourceRepository.fullName.split('/')[0];
  const input=user.provider==='github'?{title:plan.title,head:plan.sourceRepository.id===plan.repository.id?plan.branch:`${sourceOwner}:${plan.branch}`,base:plan.base,body}:{title:plan.title,description:body,source:{branch:{name:plan.branch},repository:{full_name:plan.sourceRepository.fullName}},destination:{branch:{name:plan.base}}};
  const {data}=await this.request(user,this.prPath(user,plan.repository),'POST',input);return {id:user.provider==='github'?data.number:data.id,url:user.provider==='github'?data.html_url:data.links?.html?.href,created:true};
 }
 async comments(user:ForgeUser,repository:Repository,pullRequestId:number){
  if(!Number.isSafeInteger(pullRequestId)||pullRequestId<1)throw new HostedError('Invalid pull request ID');
  await this.repository(user,repository,{fresh:true});
  const roots=user.provider==='github'?[{kind:'issue',path:`/repos/${this.path(repository)}/issues/${pullRequestId}/comments?per_page=100`},{kind:'inline',path:`/repos/${this.path(repository)}/pulls/${pullRequestId}/comments?per_page=100`},{kind:'review',path:`/repos/${this.path(repository)}/pulls/${pullRequestId}/reviews?per_page=100`}]:[{kind:'comment',path:`/repositories/${this.path(repository)}/pullrequests/${pullRequestId}/comments?pagelen=100`}];
  const comments:Array<{id:string;body:string;author:string;authorId:string;url:string;createdAt:string;source:string;parentId?:string;replyTo?:string;canReply:boolean;canReact:boolean;reactions:Array<{content:string;count:number;reacted:boolean|null}>}>=[];let bytes=0;const deadline=Date.now()+25000;
  for(const root of roots){let next:string|undefined=root.path;for(let page=0;next&&page<20;page++){if(Date.now()>deadline)throw new HostedError('Provider feedback pagination timed out; retry later',504);const response=await this.request(user,next);const values=Array.isArray(response.data)?response.data:response.data.values||[];
   for(const item of values){if(item.deleted)continue;const body=String(user.provider==='github'?item.body||'':item.content?.raw||'');if(!body.trim())continue;bytes+=body.length;if(body.length>100000||bytes>5*1024*1024)throw new HostedError('Pull request feedback exceeds the review limit',413);
    const link=String(user.provider==='github'?item.html_url||'':item.links?.html?.href||'');let url='';try{const parsed=new URL(link);if(parsed.protocol==='https:'&&parsed.hostname===(user.provider==='github'?'github.com':'bitbucket.org'))url=parsed.href;}catch{}
    const parent=item.in_reply_to_id??item.parent?.id;
    comments.push({id:`${user.provider}:${root.kind}:${item.id}`,body,authorId:String(user.provider==='github'?item.user?.id:item.user?.uuid),...(parent?{parentId:`${user.provider}:${root.kind}:${parent}`,replyTo:`${user.provider}:${root.kind}:${parent}`} : {}),canReply:user.provider==='bitbucket'||root.kind==='inline',canReact:user.provider==='github'&&root.kind!=='review',reactions:user.provider==='github'?['+1','-1','laugh','confused','heart','hooray','rocket','eyes'].filter(content=>Number(item.reactions?.[content])>0).map(content=>({content,count:Number(item.reactions[content]),reacted:null})):[],author:String(user.provider==='github'?item.user?.login||'Unknown':item.user?.display_name||item.user?.nickname||'Unknown'),url,createdAt:String(item.created_at||item.created_on||item.submitted_at||''),source:user.provider});
   }next=response.next;
  }if(next)throw new HostedError('Pull request feedback exceeds the pagination limit',413);}
  return comments.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
 }

}
