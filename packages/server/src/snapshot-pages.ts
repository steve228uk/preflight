import { PreflightError, type PreflightCore, type SnapshotFile } from '@preflight/core';

type CachedPatch = {
  reviewId: string; snapshotId: string; hash: string; head: string; base: string;
  files: Omit<SnapshotFile, 'lines'>[];
};

export function createSnapshotPager(core: PreflightCore) {
  // Retain one immutable patch per daemon. The line index is used for anchoring
  // comments elsewhere and does not need to be cached or sent to an MCP client.
  let cached: CachedPatch | undefined;
  return (snapshotId: string, query: URLSearchParams) => {
    const reviewId = query.get('reviewId');
    const fileKey = query.get('fileKey');
    const rawOffset = query.get('offset') ?? '0';
    const offset = Number(rawOffset);
    if (!reviewId) throw new PreflightError('A review ID is required.');
    if (!/^\d+$/.test(rawOffset) || !Number.isSafeInteger(offset)) throw new PreflightError('Offset must be a non-negative integer.');
    if (core.isReviewDeleted(reviewId)) throw new PreflightError('Review not found.',404);
    if (cached?.snapshotId !== snapshotId) {
      const snapshot = core.getSnapshot(snapshotId);
      if (snapshot.id !== snapshotId || snapshot.reviewId !== reviewId) throw new PreflightError('Snapshot does not belong to the specified review.', 404);
      cached = {
        reviewId, snapshotId, hash: snapshot.hash, head: snapshot.head, base: snapshot.base,
        files: snapshot.files.map(({lines, ...file}) => file),
      };
    }
    const {files, ...identity} = cached;
    if (identity.reviewId !== reviewId) throw new PreflightError('Snapshot does not belong to the specified review.', 404);
    if (fileKey === null) {
      if (offset > files.length) throw new PreflightError('Offset exceeds the file count.');
      const page = files.slice(offset, offset + 12).map(({diff, ...file}) => file);
      const end = offset + page.length;
      return {...identity, totalFiles: files.length, offset, files: page, nextOffset: end < files.length ? end : null};
    }
    const file = files.find(file => file.key === fileKey);
    if (!file) throw new PreflightError('File key does not exist in this snapshot.', 404);
    if (offset > file.diff.length) throw new PreflightError('Offset exceeds the size of the saved diff.');
    let end = Math.min(offset + 6000, file.diff.length);
    // Keep surrogate pairs intact when a caller advances by nextOffset.
    if (end < file.diff.length && /[\uD800-\uDBFF]/.test(file.diff.charAt(end - 1))) end--;
    return {...identity, fileKey, path: file.path, binary: file.binary, offset, diff: file.diff.slice(offset, end), nextOffset: end < file.diff.length ? end : null};
  };
}
