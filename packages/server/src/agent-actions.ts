import { commentBody } from '../../core/src/comment-revisions';
import { PreflightError, REACTION_EMOJI, type AgentReviewWrite, type PreflightCore, type ReactionEmoji } from '@preflight/core';
import { commentAnchor } from '../../core/src/discussion';
import { requireText } from './agent-settings';
import { preparePatch, resolveValidationProgram, type PatchBase } from './agent-patch';
import type { AgentChat, AgentProposal } from './agent-contract';

export type Action = AgentReviewWrite | {kind:'patch';patch:string;base:PatchBase} | {kind:'command';argv:string[];patchId:string};
export type Proposal = AgentProposal & {action:Action; previousSummary?:string};

export function object(input:unknown):Record<string,unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PreflightError('Provide an action object.');
  return input as Record<string,unknown>;
}

export function scopedSnapshot(core:PreflightCore,reviewId:string,snapshotId:string) {
  const review = core.getReview(reviewId);
  const snapshot = core.getSnapshot(snapshotId);
  if (snapshot.reviewId !== reviewId) throw new PreflightError('Snapshot is outside this review.',404);
  return {review,snapshot};
}

export async function prepareAction(core:PreflightCore,chat:AgentChat,input:unknown,proposals:Proposal[]):Promise<Pick<Proposal,'title'|'preview'|'action'|'previousSummary'>> {
  const data = object(input);
  const {review,snapshot} = scopedSnapshot(core,chat.reviewId,chat.snapshotId);
  if (review.status !== 'open' || review.latestSnapshotId !== snapshot.id) throw new PreflightError('This snapshot is read-only.',409);
  const kind = data.kind;
  if (kind === 'summary') {
    const body = requireText(data.body,32000,'summary text');
    return {title:'Save review summary',preview:body,action:{kind,body},previousSummary:review.summary};
  }
  if (kind === 'patch' || kind === 'command') {
    if (chat.task !== 'address') throw new PreflightError('Choose Address feedback to propose checkout changes.');
    if (kind === 'patch') {
      if (typeof data.patch !== 'string' || !data.patch.startsWith('diff --git ') || data.patch.length > 320_000)
        throw new PreflightError('Provide a unified Git patch up to 320,000 characters.');
      const patch = data.patch.endsWith('\n') ? data.patch : data.patch + '\n';
      const base = await preparePatch(core,review,snapshot,patch);
      return {title:'Apply patch',preview:patch,action:{kind,patch,base}};
    }
    const patchId = requireText(data.patchId,100,'the ID of a proposed patch');
    if (!proposals.some(item => item.id === patchId && item.action.kind === 'patch' && item.status === 'pending'))
      throw new PreflightError('Select a patch that is awaiting confirmation.');
    if (!Array.isArray(data.argv) || !data.argv.length || data.argv.length > 40 ||
        data.argv.some(arg => typeof arg !== 'string' || arg.length > 1000 || /[\x00-\x1f]/.test(arg)) ||
        !/^[\w.-]+$/.test(data.argv[0]))
      throw new PreflightError('Provide the validation program name and its exact arguments.');
    const argv = [await resolveValidationProgram(data.argv[0]), ...data.argv.slice(1)] as string[];
    return {title:'Run validation command',preview:`Working directory: isolated copy of ${review.repoPath}\n\nArguments:\n${JSON.stringify(argv,null,2)}`,action:{kind,argv,patchId}};
  }
  if (!review.policy.agentReply) throw new PreflightError('Review policy does not permit agent discussion.',403);
  if (kind === 'finding') {
    const body = requireText(data.body,12000,'finding text');
    if (!['review','file','line'].includes(String(data.subject))) throw new PreflightError('Choose a review, file, or line subject.');
    const anchor = commentAnchor(snapshot,data as Parameters<typeof commentAnchor>[1],message => new PreflightError(message,422));
    const location = anchor.subject === 'review' ? 'Review' : snapshot.files.find(file => file.key === anchor.fileKey)!.path;
    const lines = anchor.subject === 'line' ? ` (${anchor.side} line ${anchor.line}${anchor.endLine > anchor.line ? '–' + anchor.endLine : ''})` : '';
    return {title:`Save finding · ${location}${lines}`,preview:body,action:{kind,body,...anchor}};
  }
  if (kind !== 'reply' && kind !== 'reaction') throw new PreflightError('Choose a supported proposal.');
  const threadId = requireText(data.threadId,120,'a submitted thread ID');
  const thread = review.threads.find(item => item.state === 'submitted' && item.id === threadId && item.snapshotId === snapshot.id);
  if (!thread) throw new PreflightError('The submitted discussion is outside this snapshot.',404);
  const targetId = kind === 'reply' ? data.parentReplyId : data.replyId;
  const target = targetId === undefined ? thread : thread.replies.find(reply => reply.id === targetId);
  if (!target) throw new PreflightError('The reply is outside this thread.',404);
  const location = `${target.authorKind === 'agent' && target.authorName.startsWith('Agent#') ? 'Agent' : target.authorName} · ${(commentBody(target) ?? 'Deleted comment').slice(0,300)}`;
  if (kind === 'reply') {
    const body = requireText(data.body,12000,'reply text');
    return {title:'Save private reply',preview:`Reply to ${location}\n\n${body}`,action:{kind,threadId,body,...(target !== thread && {parentReplyId:target.id})}};
  }
  if (!REACTION_EMOJI.includes(data.emoji as ReactionEmoji) || typeof data.active !== 'boolean')
    throw new PreflightError('Choose a supported emoji and whether to add or remove it.');
  const emoji = data.emoji as ReactionEmoji;
  return {title:`${data.active ? 'Add' : 'Remove'} reaction ${emoji}`,preview:location,action:{kind,threadId,emoji,active:data.active,...(target !== thread && {replyId:target.id})}};
}
