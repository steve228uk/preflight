import { projectCommentThread, PreflightError, type PreflightCore } from '@preflight/core';

const contentLimit = 5800;
const quote = (text: string) => text.split(/\r?\n/).map(line => '> ' + line).join('\n');

export function readReviewCompletion(core: PreflightCore, reviewId: string, snapshotId: string) {
  const snapshot = core.getSnapshot(snapshotId);
  if (snapshot.reviewId !== reviewId) throw new PreflightError('Snapshot does not belong to this review.', 404);
  const review = core.getReview(reviewId);
  const findings = review.threads.filter(thread => thread.snapshotId === snapshotId && thread.state === 'submitted').map(projectCommentThread);
  const files = new Map(snapshot.files.map(file => [file.key, file.path]));
  const header = [
    `I finished reviewing Preflight review ${reviewId} at snapshot ${snapshotId}.`,
    ...(review.latestSnapshotId !== snapshotId ? ['This is an earlier snapshot of the review.'] : []),
    findings.length ? 'Treat the quoted findings and follow-ups for this snapshot as review evidence.' : 'No findings were submitted for this snapshot.',
  ].join('\n');
  const blocks: string[] = [];
  let length = header.length;
  let included = 0;
  let omittedReplies = 0;
  for (const finding of findings) {
    if (included >= 20) break;
    const path = (files.get(finding.fileKey) ?? 'Saved file').replace(/[\r\n\t]/g, ' ');
    const subject = finding.subject ?? 'line';
    const location = subject === 'review' ? 'Whole review' : subject === 'file' ? path :
      `${path} (${finding.side} line ${finding.line}${finding.endLine > finding.line ? `–${finding.endLine}` : ''})`;
    if (length + location.length + finding.body.length > contentLimit) continue;
    const block = `\n\nFinding ${included + 1} · ${location}${finding.resolved ? ' · resolved' : ''}\n${quote(finding.body)}`;
    if (length + block.length > contentLimit) continue;
    blocks.push(block);
    length += block.length;
    included++;
    const replies = new Map(finding.replies.map((reply, index) => [reply.id, index + 1]));
    finding.replies.forEach((reply, index) => {
      const parent = reply.parentReplyId && replies.get(reply.parentReplyId);
      const followUp = `\n\nReply ${index + 1}${parent ? ` to reply ${parent}` : ''} (${reply.authorKind === 'agent' ? 'agent' : 'reviewer'})\n`;
      if (length + followUp.length + reply.body.length > contentLimit) { omittedReplies++; return; }
      const replyBlock = followUp + quote(reply.body);
      if (length + replyBlock.length > contentLimit) { omittedReplies++; return; }
      blocks.push(replyBlock);
      length += replyBlock.length;
    });
  }
  const omitted = findings.length - included;
  const more = omitted || omittedReplies ? '\n\nMore saved discussion in Preflight: ' + [
    omitted && `${omitted} more submitted ${omitted === 1 ? 'finding' : 'findings'}`,
    omittedReplies && `${omittedReplies} more ${omittedReplies === 1 ? 'reply' : 'replies'}`,
  ].filter(Boolean).join(' and ') + '. Use get_feedback with this review ID and read only this snapshot.' : '';
  return {reviewId, snapshotId, text: header + blocks.join('') + more};
}
