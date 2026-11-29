import { projectCommentThread, PreflightError, type PreflightCore } from '@preflight/core';
import { createSnapshotPager } from './snapshot-pages';
import { readCheckoutFile } from './agent-patch';
import { object, scopedSnapshot } from './agent-actions';
import type { AgentChat } from './agent-contract';
import type { AgentRunInput } from './agent-runtimes';

const string = {type:'string'};
const integer = {type:'integer',minimum:0};
const schema = (properties:Record<string,unknown>,required:string[] = []) => ({type:'object',properties,required,additionalProperties:false});

export function agentTools(core:PreflightCore,chat:AgentChat,propose:(input:unknown)=>Promise<unknown>,writable:boolean) {
  const snapshotPage = createSnapshotPager(core);
  const tools: AgentRunInput['tools'] = {
    get_review_context:{
      description:'Read current review context and one page of submitted feedback for this chat snapshot. Use nextOffset to continue. Drafts are private.',
      schema:schema({offset:integer}),
      run:async input => {
        const {review,snapshot} = scopedSnapshot(core,chat.reviewId,chat.snapshotId);
        const offset = object(input).offset ?? 0;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new PreflightError('Invalid offset.');
        const threads = review.threads.filter(thread => thread.state === 'submitted' && thread.snapshotId === snapshot.id);
        const page = threads.slice(offset,offset+8).map(projectCommentThread).map(({legacy,replies,...thread}) => ({
          ...thread,body:thread.body.slice(0,4000),
          replies:replies.slice(-12).map(reply => ({...reply,body:reply.body.slice(0,2000)})),
        }));
        return {reviewId:review.id,title:review.title,branch:review.branch,scope:snapshot.scope,summary:review.summary.slice(0,6000),
          snapshotId:snapshot.id,latestSnapshotId:review.latestSnapshotId,hash:snapshot.hash,head:snapshot.head,base:snapshot.base,
          threads:page,nextOffset:offset+8 < threads.length ? offset+8 : null};
      },
    },
    read_snapshot:{
      description:'Page through the selected saved diff. Omit fileKey to list files. Supply fileKey to read its patch. Use nextOffset until null.',
      schema:schema({fileKey:string,offset:integer}),
      run:async input => {
        const args = object(input);
        const query = new URLSearchParams({reviewId:chat.reviewId});
        if (args.offset !== undefined) query.set('offset',String(args.offset));
        if (args.fileKey !== undefined) query.set('fileKey',String(args.fileKey));
        return snapshotPage(chat.snapshotId,query);
      },
    },
  };
  if (writable) tools.propose_review_action = {
    description:'Prepare a private action for user confirmation. Kinds: summary (body), finding (subject, body, fileKey/side/line/endLine if relevant), reply (threadId, optional parentReplyId, body), reaction (threadId, optional replyId, emoji, active). Address feedback also accepts patch (raw unified Git patch) and command (argv array, patchId returned by the patch tool). This tool only previews an action.',
    schema:schema({kind:{type:'string',enum:['summary','finding','reply','reaction',...(chat.task === 'address' ? ['patch','command'] : [])]},
      body:string,subject:{type:'string',enum:['review','file','line']},fileKey:string,side:{type:'string',enum:['old','new']},
      line:integer,endLine:integer,threadId:string,parentReplyId:string,replyId:string,emoji:string,active:{type:'boolean'},
      patch:string,patchId:string,argv:{type:'array',items:string}},['kind']),
    run:propose,
  };
  if (writable && chat.task === 'address' && !core.getReview(chat.reviewId).source) tools.read_checkout_file = {
    description:'Read a page of a regular text file in the registered local checkout, restricted to Address feedback.',
    schema:schema({path:string,offset:integer},['path']),
    run:async input => {
      const {review,snapshot} = scopedSnapshot(core,chat.reviewId,chat.snapshotId);
      const args = object(input);
      return readCheckoutFile(core,review,snapshot,{path:args.path,offset:args.offset});
    },
  };
  return tools;
}
