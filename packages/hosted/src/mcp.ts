import { projectCommentThread } from '../../core/src/comment-revisions';
import { version } from '../package.json';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import type { HostedSession } from './auth';
import type { HostedStore } from './store';
import type { Forge } from './forge';
export async function handleRemoteMcp(request:Request,session:HostedSession,store:HostedStore,forge:Forge){
 const server=new McpServer({name:'preflight-hosted',version}),actor={ownerId:session.ownerId,authorKind:session.authorKind,authorName:session.name,sessionId:(request.headers.get('x-preflight-session')||session.id).slice(0,200)};
 const read={reviewId:z.string()},mutation={...read,operationId:z.string(),expectedRevision:z.number().int().nonnegative()};
 const register=(name:string,description:string,schema:any,fn:(args:any)=>Promise<any>)=>server.tool(name,description,schema,async(args:any)=>{try{if(args.reviewId){const review=await store.getReview(actor,args.reviewId);await forge.repository(session,review.repository,{fresh:!!args.operationId});}return {content:[{type:'text' as const,text:JSON.stringify(await fn(args))}]};}catch(error:any){return {isError:true,content:[{type:'text' as const,text:error.status?error.message:'Request failed'}]};}});
 register('list_reviews','List accessible owner-private reviews.',{},async()=>{const result=[];for(const review of await store.listReviews(actor)){try{await forge.repository(session,review.repository);result.push(review);}catch{}}return result;});
 const currentReview=async({reviewId}:{reviewId:string})=>{
   const detail=await store.getReview(actor,reviewId);
   return {...detail,threads:detail.threads.map(projectCommentThread)};
 };
 register('get_review','Read a stored review and its submitted history.',read,currentReview);
 register('get_feedback','Read submitted feedback without acknowledging delivery.',read,currentReview);
 register('acknowledge_feedback','Acknowledge exact submitted feedback only after processing it.',{...mutation,submissionIds:z.array(z.string())},a=>store.ackFeedback(actor,a.reviewId,a));
 register('reply_to_thread','Reply as the authenticated agent.',{...mutation,threadId:z.string(),body:z.string(),parentReplyId:z.string().optional()},a=>store.reply(actor,a.reviewId,a));
 register('resolve_thread','Resolve a submitted thread if owner policy allows.',{...mutation,threadId:z.string(),resolved:z.boolean()},a=>store.resolveThread(actor,a.reviewId,a));
 register('set_reaction','Add or remove your reaction to a submitted thread or reply.',{...mutation,threadId:z.string(),replyId:z.string().optional(),emoji:z.enum(['👍','👎','❤️','🎉','🚀','👀']),active:z.boolean()},a=>store.setReaction(actor,a.reviewId,a));
 register('set_summary','Save a private walkthrough of what changed and where to focus. Pass the snapshotId you inspected to reject stale writes.',{...mutation,snapshotId:z.string().optional(),body:z.string()},a=>store.setSummary(actor,a.reviewId,a));
 register('add_note','Append an agent note.',{...mutation,body:z.string()},a=>store.addNote(actor,a.reviewId,a));
 register('submit_review','Publish an agent verdict and line, file or whole-review discussions. Approval requires explicit policy.',{...mutation,snapshotId:z.string(),verdict:z.enum(['comment','request_changes','approve']),comments:z.array(z.object({subject:z.enum(['line','file','review']).optional(),fileKey:z.string().optional(),side:z.enum(['old','new']).optional(),line:z.number().int().positive().optional(),endLine:z.number().int().positive().optional(),body:z.string()})).optional()},a=>store.submitReview(actor,a.reviewId,a));
 const transport=new WebStandardStreamableHTTPServerTransport({enableJsonResponse:true,sessionIdGenerator:undefined,maxRequestBodySize:1024*1024});await server.connect(transport);
 try{return await transport.handleRequest(request);}finally{await server.close();}
}
