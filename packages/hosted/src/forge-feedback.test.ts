import { test,expect } from 'bun:test';
import { Forge } from './forge';
for(const provider of ['github','bitbucket'] as const){
 test(provider+' retrieves attributed feedback across pages',async()=>{
  const methods:string[]=[];
  const forge=new Forge(async(input,init)=>{
   methods.push(init?.method||'GET');const url=new URL(String(input));
   if(url.pathname.endsWith('/owner/repo'))return Response.json(provider==='github'?{id:123,full_name:'owner/repo'}:{uuid:'123',full_name:'owner/repo'});
   if(provider==='github'&&url.pathname.includes('/pulls/'))return Response.json([]);
   const id=url.searchParams.has('page')?2:1;
   const comment=provider==='github'?{id,body:`Comment ${id}`,user:{login:'Reviewer'},created_at:'2026-11-17T10:00:00Z',html_url:'https://github.com/owner/repo/pull/7'}:{id,content:{raw:`Comment ${id}`},user:{display_name:'Reviewer'},created_on:'2026-11-17T10:00:00Z',links:{html:{href:'https://bitbucket.org/owner/repo/pull-requests/7'}}};
   const next=new URL(url);next.searchParams.set('page','2');
   return provider==='github'?Response.json([comment],{headers:id===1?{Link:`<${next}>; rel="next"`}:{}}):Response.json({values:[comment],...(id===1?{next:String(next)}:{})});
  });
  const comments=await forge.comments({provider,ownerId:'owner',name:'Owner',accessToken:'token'},{provider,id:'123',fullName:'owner/repo'},7);
  expect(comments).toHaveLength(2);expect(comments[0]!.author).toBe('Reviewer');expect(comments[0]!.id).toBe(provider==='github'?'github:issue:1':'bitbucket:comment:1');expect(methods.every(method=>method==='GET')).toBe(true);
 });
}
