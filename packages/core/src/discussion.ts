export type CommentSubject = 'line' | 'file' | 'review';
export const REACTION_EMOJI = ['👍', '👎', '❤️', '🎉', '🚀', '👀'] as const;
export type ReactionEmoji = typeof REACTION_EMOJI[number];
export type Reaction = { emoji: ReactionEmoji; authorKind: 'human' | 'agent'; authorName: string; createdAt: string };
export type CommentAnchorInput = { subject?: CommentSubject; fileKey?: string; side?: 'old' | 'new'; line?: number; endLine?: number };
type Fail = (message: string) => Error;
export function commentAnchor(snapshot: {files: Array<{key:string;lines:Array<{side:string;line:number}>}>}, input: CommentAnchorInput, fail: Fail = message => new Error(message)) {
  const subject = input.subject ?? 'line';
  if (!['line', 'file', 'review'].includes(subject)) throw fail('Invalid comment subject');
  if (subject === 'review') {
    if ((input.fileKey !== undefined && input.fileKey !== '') || (input.line !== undefined && input.line !== 0) || (input.endLine !== undefined && input.endLine !== 0) || (input.side !== undefined && input.side !== 'new')) throw fail('Review comments cannot have a file or line anchor');
    return {subject, fileKey:'', side:'new' as const, line:0, endLine:0};
  }
  const file = snapshot.files.find(file => file.key === input.fileKey);
  if (!file) throw fail('Comment file is absent from its snapshot');
  if (subject === 'file') {
    if ((input.line !== undefined && input.line !== 0) || (input.endLine !== undefined && input.endLine !== 0) || (input.side !== undefined && input.side !== 'new')) throw fail('File comments cannot have a line anchor');
    return {subject, fileKey:file.key, side:'new' as const, line:0, endLine:0};
  }
  const line = input.line!, endLine = input.endLine ?? line, side = input.side!;
  if (!['old','new'].includes(side) || !Number.isSafeInteger(line) || !Number.isSafeInteger(endLine) || line < 1 || endLine < line || endLine-line > 500) throw fail('Invalid snapshot anchor');
  for (let n=line; n<=endLine; n++) if (!file.lines.some(item => item.side===side && item.line===n)) throw fail('Anchor line is absent from its snapshot and side');
  return {subject, fileKey:file.key, side, line, endLine};
}
export function validateReplyParents(replies: Array<{id:string;parentReplyId?:string}>, fail: Fail = message => new Error(message)) {
  const all = new Map(replies.map(reply => [reply.id,reply]));
  if (all.size !== replies.length || replies.some(reply => typeof reply.id !== 'string' || !reply.id)) throw fail('Reply IDs must be unique');
  for (const reply of replies) {
    const seen = new Set([reply.id]); let parent = reply.parentReplyId;
    while (parent !== undefined) {
      if (typeof parent !== 'string' || !all.has(parent)) throw fail('Parent reply must belong to this thread');
      if (seen.has(parent)) throw fail('Reply parents cannot form a cycle');
      seen.add(parent); parent = all.get(parent)!.parentReplyId;
    }
  }
}
export function reactionKey(reaction: Pick<Reaction,'emoji'|'authorKind'|'authorName'>) {return JSON.stringify([reaction.emoji,reaction.authorKind,reaction.authorName]);}
export function validateReactions(value: unknown, fail: Fail = message => new Error(message)): Reaction[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw fail('Invalid reactions');
  const keys = new Set<string>();
  return value.map(item => {
    if (!item || !REACTION_EMOJI.includes(item.emoji) || !['human','agent'].includes(item.authorKind) || typeof item.authorName !== 'string' || !item.authorName.trim() || item.authorName.length>200 || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) throw fail('Invalid reaction');
    const reaction:Reaction = {emoji:item.emoji,authorKind:item.authorKind,authorName:item.authorName,createdAt:item.createdAt};
    const key = reactionKey(reaction); if (keys.has(key)) throw fail('Duplicate reaction'); keys.add(key); return reaction;
  });
}
export function setActorReaction(target: {reactions?:Reaction[]}, input: {emoji:ReactionEmoji;active:boolean}, actor: {authorKind:'human'|'agent';authorName:string}, fail: Fail = message => new Error(message)) {
  if (!REACTION_EMOJI.includes(input.emoji) || typeof input.active !== 'boolean') throw fail('Invalid reaction');
  const key = reactionKey({...input,...actor}), reactions = target.reactions ?? [];
  const exists = reactions.some(reaction => reactionKey(reaction)===key);
  if (exists === input.active) return false;
  target.reactions = input.active ? [...reactions,{emoji:input.emoji,...actor,createdAt:new Date().toISOString()}] : reactions.filter(reaction => reactionKey(reaction)!==key);
  return true;
}
export function replyOriginal<T extends {reactions?:Reaction[];revisions?:unknown}>(reply:T) {const {reactions,revisions,...original}=reply;return original;}
