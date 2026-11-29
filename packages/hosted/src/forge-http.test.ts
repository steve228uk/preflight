import {test,expect} from 'bun:test';
import {Forge} from './forge';
import {startHostedServer} from './server';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
test('forge routes require browser human, verify binding and replay owned operations',async()=>{
 const repository={provider:'github' as const,id:'123',fullName:'owner/repo'},review:any={id:'review',ownerId:'github:42',repository,branch:'feature',snapshot:{head:'abc',scope:'committed'},notes:[],threads:[],snapshots:[],submissions:[],policy:{}},binding={repository,pullRequestId:7,url:'https://github.com/owner/repo/pull/7'};
 let saved:any=null,writes=0,allow=true;const comments:any[]=[],receipts=new Map<string,{hash:string;result:any}>();
 const forge=new Forge(async(input,init)=>{const path=new URL(String(input)).pathname;if(!allow)return new Response('',{status:403});
  if(path.endsWith('/owner/repo'))return Response.json({id:123,full_name:'owner/repo'});
  if(path.endsWith('/pulls/7'))return Response.json({title:'PR',state:'open',mergeable:true,head:{repo:{id:123},ref:'feature',sha:'abc'},base:{repo:{id:123},ref:'main'}});
  if(init?.method==='POST'){writes++;const item={id:10,body:JSON.parse(String(init.body)).body,user:{id:42,login:'Owner'}};comments.push(item);return Response.json(item);}
  if(path.includes('/issues/'))return Response.json(comments);if(path.endsWith('/check-runs'))return Response.json({check_runs:[]});return Response.json([]);
 });
 const store:any={getReview:async()=>({...review,forgeBinding:saved}),getForgeBinding:async()=>saved,linkForgeBinding:async(_:any,_id:any,input:any)=>saved=input.binding,runForgeOperation:async(_:any,_id:any,input:any,work:any)=>{const hash=JSON.stringify(input.payload),old=receipts.get(input.operationId);if(old){if(old.hash!==hash)throw Object.assign(Error('Operation mismatch'),{status:409});return old.result;}const result=await work();receipts.set(input.operationId,{hash,result});return result;}};
 for(const method of ['submitReview','reply','setReaction'])store[method]=async(actor:any,_id:string,data:any)=>({actor,data});
 const auth:any={getSession:async(req:Request)=>{const token=req.headers.get('authorization');return {id:'session',ownerId:'github:42',name:'Owner',provider:'github',accessToken:'mock',authorKind:token==='agent'?'agent':'human',...(token?{credentialId:'paired'}:{})};}};
 const probe=Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('')});const port=probe.port!;probe.stop(true);const base=`http://127.0.0.1:${port}`,server=startHostedServer({store,auth,forge,publicUrl:base,secret:'test',port,hostname:'127.0.0.1'});
 const call=(action:string,data:any,token?:string)=>fetch(base+'/api/v1/reviews/review/'+action,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:token}:{})},body:JSON.stringify(data)});
 try{
  for(const token of ['agent','producer'])expect((await call('forge-link',{url:binding.url,operationId:'link'},token)).status).toBe(403);
  expect((await call('forge-link',{url:binding.url,operationId:'link'})).status).toBe(200);
  const data:{body:string;operationId:string;previewToken?:string}={body:'Visible comment',operationId:'comment-1'};
  const preview=await (await call('forge-feedback/preview',data)).json() as any;
  for(const token of ['agent','producer'])expect((await call('forge-feedback/comment',data,token)).status).toBe(403);
  expect((await call('forge-feedback/comment',data)).status).toBe(403);expect(writes).toBe(0);
  data.previewToken=preview.previewToken;
  saved={...binding,pullRequestId:8,url:'https://github.com/owner/repo/pull/8'};
  const stale=await call('forge-feedback/comment',data);expect(stale.status).toBe(409);expect((await stale.json() as any).error).toContain('pull request changed');expect(writes).toBe(0);
  saved=binding;
  expect((await call('forge-feedback/reply',{...data,commentId:'github:inline:9'})).status).toBe(409);expect(writes).toBe(0);
  expect((await call('forge-feedback/comment',{...data,previewToken:preview.previewToken+'tamper'})).status).toBe(403);expect(writes).toBe(0);
  expect((await call('forge-feedback/comment',data)).status).toBe(200);expect(comments[0].body).toBe(preview.body);
  expect((await call('forge-feedback/comment',data)).status).toBe(200);expect(writes).toBe(1);
  expect((await call('forge-feedback/comment',{...data,body:'changed'})).status).toBe(409);
  const submit=await (await call('submit',{operationId:'private-submit',expectedRevision:0,snapshotId:'snap',verdict:'comment',comments:[{subject:'review',body:'Review-wide discussion'}]})).json() as any;expect(submit.data.comments[0].subject).toBe('review');
  for(const [action,payload] of [['replies',{body:'Nested reply',parentReplyId:'reply-1'}],['reactions',{emoji:'👍',active:true,replyId:'reply-1'}]] as const){const response=await fetch(base+'/api/v1/threads/thread-1/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reviewId:'review',operationId:action,expectedRevision:0,...payload})});expect(response.status).toBe(200);const result=await response.json() as any;expect(result.data.threadId).toBe('thread-1');expect(result.data).toMatchObject(payload);}
  const client=new Client({name:'discussion-schema-test',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'agent'}}}));
  try{for(const [name,args] of [['submit_review',{snapshotId:'snap',verdict:'comment',comments:[{subject:'review',body:'Agent discussion'}]}],['reply_to_thread',{threadId:'thread-1',body:'Nested',parentReplyId:'reply-1'}],['set_reaction',{threadId:'thread-1',replyId:'reply-1',emoji:'👍',active:true}]] as const){const result=await client.callTool({name,arguments:{reviewId:'review',operationId:name,expectedRevision:0,...args}});expect(result.isError).not.toBe(true);expect(JSON.parse((result.content as any)[0].text).data).toMatchObject(args);}}finally{await client.close();}
  allow=false;expect((await call('forge-feedback/comment',{...data,operationId:'new'})).status).toBe(403);expect(writes).toBe(1);
 }finally{server.stop(true);}
});
