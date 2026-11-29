import {createHash} from 'node:crypto';
import {Forge,type ForgeUser} from './forge';
import {HostedError} from './store';
import {pages,type ForgeBinding} from './forge-status';
export const reactionContents=['+1','-1','laugh','confused','heart','hooray','rocket','eyes'] as const;
type Comment=Awaited<ReturnType<Forge['comments']>>[number];
export function preparedComment(user:ForgeUser,binding:ForgeBinding,input:{body:unknown;operationId:unknown;commentId?:unknown}){
 if(typeof input.body!=='string'||!input.body.trim()||input.body.length>30000)throw new HostedError('Comment must contain 1–30,000 characters');
 if(typeof input.operationId!=='string'||!/^[\w-]{1,200}$/.test(input.operationId))throw new HostedError('Invalid operation ID');
 const hash=createHash('sha256').update(JSON.stringify([user.ownerId,binding.repository.id,binding.pullRequestId,input.operationId,input.commentId??null,input.body])).digest('hex').slice(0,24);
 const marker=user.provider==='github'?`<!-- preflight-discussion:${hash} -->`:`Preflight reference: ${hash.slice(0,12)}`;
 return {body:input.body+'\n\n'+marker,marker};
}
export async function postComment(forge:Forge,user:ForgeUser,binding:ForgeBinding,input:{body:string;operationId:string;commentId?:string}){
 const prepared=preparedComment(user,binding,input),comments=await forge.comments(user,binding.repository,binding.pullRequestId),parent=input.commentId?comments.find(c=>c.id===input.commentId):undefined;
 if(input.commentId&&(!parent||!parent.canReply))throw new HostedError('This comment cannot be replied to through the provider API',409);
 const replyTo=parent?(user.provider==='github'?parent.parentId||parent.id:parent.id):undefined;
 const recovered=comments.find(c=>c.authorId===user.ownerId.slice(user.provider.length+1)&&c.body===prepared.body&&(c.parentId||undefined)===replyTo);
 if(recovered)return {id:recovered.id,url:recovered.url,recovered:true};
 const path=forge.path(binding.repository),root=forge.prPath(user,binding.repository)+'/'+binding.pullRequestId;
 const numeric=replyTo?.split(':').at(-1);if(numeric&&!/^\d+$/.test(numeric))throw new HostedError('Invalid parent comment',502);
 const endpoint=user.provider==='github'?replyTo?root+`/comments/${numeric}/replies`:`/repos/${path}/issues/${binding.pullRequestId}/comments`:root+'/comments';
 const {data}=await forge.request(user,endpoint,'POST',user.provider==='github'?{body:prepared.body}:{content:{raw:prepared.body},...(replyTo?{parent:{id:Number(numeric)}}:{})});
 return {id:`${user.provider}:${user.provider==='github'?(replyTo?'inline':'issue'):'comment'}:${data.id}`,url:user.provider==='github'?data.html_url:data.links?.html?.href,recovered:false};
}
function reactionPath(forge:Forge,binding:ForgeBinding,comment:Comment){
 const match=/^github:(issue|inline):(\d+)$/.exec(comment.id);if(!match)throw new HostedError('Reactions are unavailable for this comment',409);
 return `/repos/${forge.path(binding.repository)}/${match[1]==='issue'?'issues':'pulls'}/comments/${match[2]}/reactions`;
}
export async function reactionsFor(forge:Forge,user:ForgeUser,binding:ForgeBinding,comment:Comment){
 const values=await pages(forge,user,reactionPath(forge,binding,comment)+'?per_page=100',undefined,5),ownId=user.ownerId.slice('github:'.length);
 return reactionContents.map(content=>({content,count:values.filter(v=>v.content===content).length,reacted:values.some(v=>v.content===content&&String(v.user?.id)===ownId)})).filter(r=>r.count>0);
}
export async function withReactionState(forge:Forge,user:ForgeUser,binding:ForgeBinding,comments:Comment[]){
 let reads=0;const deadline=Date.now()+25000;
 // Aggregate counts come with comments. Membership is only fetched for non-empty aggregates.
 for(const comment of comments){if(!comment.canReact||!comment.reactions.length)continue;
  if(++reads>30||Date.now()>deadline){comment.canReact=false;continue;}
  try{comment.reactions=await reactionsFor(forge,user,binding,comment);}catch(error:any){if(error.status===429)throw error;comment.canReact=false;}
 }return comments;
}
export async function setForgeReaction(forge:Forge,user:ForgeUser,binding:ForgeBinding,input:{commentId:string;content:string;active:boolean}){
 if(user.provider!=='github')throw new HostedError('This provider does not expose comment reactions through its public API',409);
 if(!reactionContents.includes(input.content as any)||typeof input.active!=='boolean')throw new HostedError('Invalid reaction');
 const comments=await forge.comments(user,binding.repository,binding.pullRequestId),comment=comments.find(c=>c.id===input.commentId);if(!comment||!comment.canReact)throw new HostedError('Comment is unavailable for reactions',409);
 const path=reactionPath(forge,binding,comment);
 if(input.active)await forge.request(user,path,'POST',{content:input.content});
 else{const current=await pages(forge,user,path+'?per_page=100',undefined,5),own=current.filter(r=>r.content===input.content&&String(r.user?.id)===user.ownerId.slice('github:'.length));for(const reaction of own){if(!Number.isSafeInteger(reaction.id))throw new HostedError('Invalid provider reaction identity',502);await forge.request(user,path+'/'+reaction.id,'DELETE');}}
 return {commentId:comment.id,content:input.content,active:input.active};
}
