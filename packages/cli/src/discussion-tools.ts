import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { api } from './daemon';

const scope = {reviewId:z.string().min(1), snapshotId:z.string().min(1), fileKey:z.string().min(1)};
const write = {body:z.string().max(100000).refine(body => !!body.trim(), 'A comment or reply is required.'), operationId:z.string().uuid()};
const metadata = {ui:{visibility:['app']}};
const writeHints = {readOnlyHint:false, destructiveHint:false, idempotentHint:true, openWorldHint:false};

async function request(reviewId:string, query:URLSearchParams | null, data?:unknown) {
  const path = '/reviews/' + encodeURIComponent(reviewId) + '/line-discussions';
  try {
    const result = query
      ? await api(path + '?' + query.toString())
      : await api(path, {method:'POST', data, agentName:'Preflight app'});
    return {structuredContent:result, content:[]};
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not reach Preflight.';
    const oldDaemon = message === 'Not found' && (error as {status?:number}).status === 404;
    return {isError:true, content:[{type:'text' as const, text:oldDaemon
      ? 'Update and restart the local Preflight daemon to use inline discussion.'
      : message}]};
  }
}

export function registerLineDiscussionTools(server:McpServer) {
  server.registerTool('get_review_completion', {
    title:'Prepare submitted findings', description:'Read the submitted private findings for the exact snapshot in this review card.',
    inputSchema:z.object({reviewId:scope.reviewId,snapshotId:scope.snapshotId}),
    _meta:metadata, annotations:{readOnlyHint:true, openWorldHint:false},
  }, async ({reviewId,snapshotId}) => {
    try {
      const query = new URLSearchParams({snapshotId});
      const result = await api('/reviews/' + encodeURIComponent(reviewId) + '/review-completion?' + query);
      return {structuredContent:result, content:[]};
    } catch (error) {
      return {isError:true, content:[{type:'text' as const, text:error instanceof Error ? error.message : 'Could not read the submitted findings.'}]};
    }
  });

  server.registerTool('list_line_discussions', {
    title:'Read line discussions',description:'Read submitted private line comments and replies for one saved snapshot file.',
    inputSchema:z.object(scope), _meta:metadata, annotations:{readOnlyHint:true, openWorldHint:false},
  }, ({reviewId,snapshotId,fileKey}) => request(reviewId,new URLSearchParams({snapshotId,fileKey})));

  server.registerTool('post_line_comment', {
    title:'Post private line comment',description:'Submit this line comment to the private Preflight review. Reuse its operation ID for retries.',
    inputSchema:z.object({...scope,...write,side:z.enum(['old','new']),line:z.number().int().positive()}),
    _meta:metadata, annotations:writeHints,
  }, ({reviewId,...args}) => request(reviewId,null,{kind:'comment',...args}));

  server.registerTool('post_line_reply', {
    title:'Reply in Preflight',description:'Reply privately to a submitted line discussion. Reuse its operation ID for retries.',
    inputSchema:z.object({...scope,...write,threadId:z.string().min(1),parentReplyId:z.string().min(1).optional()}),
    _meta:metadata, annotations:writeHints,
  }, ({reviewId,...args}) => request(reviewId,null,{kind:'reply',...args}));
}
