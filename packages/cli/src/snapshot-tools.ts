import { reviewSettings } from "./settings-tools";
import type { Review, Snapshot } from '@preflight/core';
import { createHash } from 'node:crypto';
import { nameOf, projectLabel, reviewProject } from '../../core/src/review-project';
import { api, cliPort } from './daemon';

type InboxReview = Review & { inboxState: string };

function repositoryName(review: Review) {
  return review.source?.repository ?? (nameOf(projectLabel(reviewProject(review))) || 'Unknown project');
}

export async function reviewInbox(offset: number) {
  const saved: InboxReview[] = await api('/reviews');
  const end = offset + 40;
  return {
    reviews: saved.slice(offset, end).map(review => ({
      id: review.id,
      title: review.title,
      repository: repositoryName(review),
      projectId: createHash('sha256').update(reviewProject(review)).digest('hex'),
      status: review.status === 'archived' ? 'archived' : review.inboxState,
    })),
    nextOffset: end < saved.length ? end : null,
  };
}

type SavedReview = Review & { snapshot: Snapshot | null };
export async function reviewCard(review: SavedReview) {
  const snapshot = review.snapshot;
  if (!snapshot) throw Error('This review has no saved snapshot.');
  const {reviewFocus, reviewInstruction} = await reviewSettings();
  return {
    reviewFocus, reviewInstruction,
    reviewId: review.id, snapshotId: snapshot.id, hash: snapshot.hash,
    title: review.title, repository: repositoryName(review),
    summary: review.summary, summarySnapshotId: review.summarySnapshotId ?? null,
    summaryTruncated: review.summary.length > 4000, status: review.status,
    pullRequest: review.source?.number, url: review.source?.url,
    head: snapshot.head, base: snapshot.base, branch: review.branch, baseRef: review.baseRef,
    fileCount: snapshot.files.length, firstFiles: snapshot.files.slice(0, 5).map(file => file.path),
    deskUrl: `http://127.0.0.1:${cliPort()}/reviews/${encodeURIComponent(review.id)}/overview`,
  };
}

export async function importBitbucketPr(url: string, sourceCommit?: string, destinationCommit?: string) {
  if (Boolean(sourceCommit) !== Boolean(destinationCommit)) throw Error('Supply both commit references together.');
  return reviewCard(await api('/connections/bitbucket/review', { method: 'POST', timeout: 50000, data: {url, sourceCommit, destinationCommit} }));
}

export async function readSnapshotPage(args: {reviewId: string; snapshotId: string; fileKey?: string; offset?: number}) {
  const {reviewId, snapshotId, fileKey, offset} = args;
  const query = new URLSearchParams({reviewId});
  if (fileKey !== undefined) query.set('fileKey', fileKey);
  if (offset !== undefined) query.set('offset', String(offset));
  return api('/snapshots/' + encodeURIComponent(snapshotId) + '/page?' + query);
}
