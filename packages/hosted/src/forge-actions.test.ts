import {test,expect} from 'bun:test';
import {Forge} from './forge';
import {postComment,preparedComment,setForgeReaction,withReactionState} from './forge-actions';
for(const provider of ['github','bitbucket'] as const){
 const user={provider,ownerId:provider+':42',name:'Owner',accessToken:'token'},repository={provider,id:'123',fullName:'owner/repo'},binding={repository,pullRequestId:7,url:'https://example.test/pr/7'};
 test(provider+' retries lost comment response without duplicate and preserves reply parent',async()=>{
  let writes=0,lost=true;const items:any[]=[];
  const forge=new Forge(async(input,init)=>{const path=new URL(String(input)).pathname;
   if(path.endsWith('/owner/repo'))return Response.json(provider==='github'?{id:123,full_name:'owner/repo'}:{uuid:'123',full_name:'owner/repo'});
   if(init?.method==='POST'){writes++;const value=JSON.parse(String(init.body));const item=provider==='github'?{id:10,body:value.body,user:{id:42,login:'Owner'},html_url:'https://github.com/owner/repo/pull/7'}:{id:10,content:value.content,parent:value.parent,user:{uuid:'42',display_name:'Owner'},links:{html:{href:'https://bitbucket.org/owner/repo/pull-requests/7'}}};items.push(item);if(lost){lost=false;throw Error('lost response');}return Response.json(item);}
   if(provider==='github'&&path.includes('/pulls/'))return Response.json([]);
   return Response.json(provider==='github'?items:{values:items});
  });
  const input={body:'Looks good',operationId:'operation-1'};
  await expect(postComment(forge,user,binding,input)).rejects.toThrow('Provider request timed out or disconnected');
  const replay=await postComment(forge,user,binding,input);expect(replay.recovered).toBe(true);expect(writes).toBe(1);
  const preview=preparedComment(user,binding,input);expect(provider==='github'?items[0].body:items[0].content.raw).toBe(preview.body);
  if(provider==='bitbucket'){await postComment(forge,user,binding,{body:'A reply',operationId:'operation-2',commentId:'bitbucket:comment:10'});expect(items[1].parent.id).toBe(10);}
  else await expect(postComment(forge,user,binding,{body:'A reply',operationId:'operation-2',commentId:'github:issue:10'})).rejects.toThrow('cannot be replied');
 });
}
test('GitHub reaction removal deletes only the current user reaction, tolerates 204',async()=>{
 const user={provider:'github' as const,ownerId:'github:42',name:'Owner',accessToken:'token'},binding={repository:{provider:'github' as const,id:'123',fullName:'owner/repo'},pullRequestId:7,url:'https://github.com/owner/repo/pull/7'};
 const deleted:string[]=[];const forge=new Forge(async(input,init)=>{const path=new URL(String(input)).pathname;
  if(path.endsWith('/owner/repo'))return Response.json({id:123,full_name:'owner/repo'});
  if(init?.method==='DELETE'){deleted.push(path);return new Response(null,{status:204});}
  if(path.endsWith('/reactions'))return Response.json([{id:1,user:{id:42},content:'heart'},{id:2,user:{id:99},content:'heart'}]);
  if(path.includes('/issues/'))return Response.json([{id:9,body:'Comment',user:{id:99},reactions:{heart:2}}]);
  return Response.json([]);
 });
 const comments=await forge.comments(user,binding.repository,7);await withReactionState(forge,user,binding,comments);expect(comments[0]!.reactions).toEqual([{content:'heart',count:2,reacted:true}]);
 await setForgeReaction(forge,user,binding,{commentId:'github:issue:9',content:'heart',active:false});expect(deleted).toEqual(['/repos/owner/repo/issues/comments/9/reactions/1']);
 await expect(setForgeReaction(forge,user,binding,{commentId:'github:issue:999',content:'heart',active:true})).rejects.toThrow('unavailable');
});
