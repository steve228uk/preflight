export type CommentRevision = {
  id: string;
  body: string | null;
  createdAt: string;
  authorName: string;
};

type Comment = { body: string; revisions?: CommentRevision[] };

export function commentBody(comment: Comment): string | null {
  if (comment.revisions?.some(revision => revision.body === null)) return null;
  return comment.revisions?.at(-1)?.body ?? comment.body;
}

export function appendCommentRevision(comment: Comment, body: string | null, authorName: string, revisionId: string) {
  const current = commentBody(comment);
  if (current === null || current === body) return false;
  const previousTime = Date.parse(comment.revisions?.at(-1)?.createdAt ?? "");
  const createdAt = new Date(Number.isFinite(previousTime) ? Math.max(Date.now(), previousTime + 1) : Date.now()).toISOString();
  comment.revisions = [...(comment.revisions ?? []), { id: revisionId, body, createdAt, authorName }];
  return true;
}

function validRevision(value: unknown): value is CommentRevision {
  if (!value || typeof value !== "object") return false;
  const { id, body, authorName, createdAt } = value as Partial<CommentRevision>;
  return typeof id === "string" && id.length > 0 && id.length <= 200 &&
    (body === null || (typeof body === "string" && !!body.trim() && body.length <= 100000)) &&
    typeof authorName === "string" && !!authorName.trim() && authorName.length <= 200 &&
    typeof createdAt === "string" && Number.isFinite(Date.parse(createdAt));
}

export function mergeCommentRevisions(
  current: CommentRevision[] | undefined,
  incoming: unknown,
  fail: (message: string) => Error,
): CommentRevision[] {
  if (incoming === undefined) return current ?? [];
  if (!Array.isArray(incoming)) throw fail("Invalid comment history.");
  const byId = new Map((current ?? []).map(revision => [revision.id, revision]));
  for (const revision of incoming) {
    if (!validRevision(revision)) throw fail("Invalid comment revision.");
    const { id, body, authorName, createdAt } = revision;
    const previous = byId.get(id);
    if (previous && (previous.body !== body || previous.authorName !== authorName || previous.createdAt !== createdAt)) {
      throw fail("Comment revisions are immutable.");
    }
    byId.set(id, { id, body, authorName, createdAt });
  }
  return [...byId.values()].sort((left, right) =>
    Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
    (left.id < right.id ? -1 : Number(left.id !== right.id)),
  );
}

function projectComment<T extends Comment>(comment: T): T {
  const { revisions, ...original } = comment;
  return { ...original, body: commentBody(comment) ?? "Comment deleted" } as T;
}

export function projectCommentThread<T extends Comment & { replies: Comment[] }>(thread: T): T {
  return { ...projectComment(thread), replies: thread.replies.map(projectComment) };
}
