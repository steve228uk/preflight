import {
  localDataSource,
  request,
  ApiError,
  commentPath,
  type DataSource,
} from "./data-source";
import type { ReviewDetail, Thread, NewComment, Policy } from "./types";
/** Saved reviews remain usable while the publishing laptop is offline. Drafts stay in this browser until submitted. */
export function createHostedDataSource(
  storage: Pick<Storage, "getItem" | "setItem"> = localStorage,
  userId = "owner",
): DataSource {
  const revisions = new Map<string, number>();
  const threadReviews = new Map<string, string>();
  const operations = new Map<
    string,
    { operationId: string; expectedRevision: number }
  >();
  const key = (id: string) => `preflight.hosted-drafts:${userId}:${id}`;
  const drafts = (id: string): Thread[] => {
    try {
      return JSON.parse(storage.getItem(key(id)) || "[]");
    } catch {
      return [];
    }
  };
  const save = (id: string, value: Thread[]) =>
    storage.setItem(key(id), JSON.stringify(value));
  async function mutate<T>(
    id: string,
    path: string,
    method: string,
    body: Record<string, unknown>,
  ): Promise<T> {
    const signature = JSON.stringify([id, path, method, body]);
    if (!revisions.has(id)) await source.getReview(id);
    const operation = operations.get(signature) ?? {
      operationId: crypto.randomUUID(),
      expectedRevision: revisions.get(id)!,
    };
    operations.set(signature, operation);
    try {
      const result = await request<T>(path, method, {
        ...body,
        reviewId: id,
        ...operation,
      });
      operations.delete(signature);
      if (
        result &&
        typeof result === "object" &&
        "revision" in result &&
        typeof result.revision === "number"
      )
        revisions.set(id, result.revision);
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        operations.delete(signature);
        revisions.delete(id);
      }
      throw error;
    }
  }
  const reviewFor = (threadId: string) => {
    const id = threadReviews.get(threadId);
    if (!id) throw new Error("Reload this review before changing the thread.");
    return id;
  };
  const source: DataSource = {
    ...localDataSource,
    getReview: async (id) => {
      const review = await request<ReviewDetail>(
        `/reviews/${encodeURIComponent(id)}?compact=1`,
      );
      if (typeof review.revision === "number")
        revisions.set(id, review.revision);
      for (const thread of review.threads) threadReviews.set(thread.id, id);
      return { ...review, threads: [...review.threads, ...drafts(id)] };
    },
    deleteReview: async (id) => {
      const result = await mutate(id, `/reviews/${encodeURIComponent(id)}`, "DELETE", {});
      try { save(id, []); } catch {}
      return result;
    },
    createReview: async () => {
      throw new Error("Publish a review from Preflight on your local machine.");
    },
    capture: async (id) => (await source.getReview(id)).snapshot,
    updateReview: async () => {
      throw new Error(
        "Change the comparison in the local workspace that published this review.",
      );
    },
    comment: async (id, input: NewComment) => {
      const thread: Thread = {
        ...input,
        id: `draft_${crypto.randomUUID()}`,
        reviewId: id,
        authorKind: "human",
        authorName: "You",
        state: "draft",
        resolved: false,
        replies: [],
        createdAt: new Date().toISOString(),
      };
      save(id, [...drafts(id), thread]);
      return thread;
    },
    editComment: async (id, threadId, body, replyId) => {
      if (!threadId.startsWith("draft_") || replyId) {
        return mutate(id, commentPath(id, threadId), "PATCH", { body, replyId });
      }
      const saved = drafts(id);
      if (!saved.some(thread => thread.id === threadId)) throw new Error("This draft is no longer available.");
      if (!body.trim() || body.length > 100000) throw new Error("Comment must contain 1–100000 characters.");
      save(id, saved.map(thread => thread.id === threadId ? { ...thread, body } : thread));
    },
    deleteComment: async (id, threadId, replyId) => {
      if (!threadId.startsWith("draft_") || replyId) {
        return mutate(id, commentPath(id, threadId), "DELETE", { replyId });
      }
      save(id, drafts(id).filter(thread => thread.id !== threadId));
    },
    submit: async (id, snapshotId, verdict, commentIds) => {
      const selected = drafts(id).filter((thread) =>
        commentIds.includes(thread.id),
      );
      const result = await mutate(
        id,
        `/reviews/${encodeURIComponent(id)}/submit`,
        "POST",
        {
          snapshotId,
          verdict,
          comments: selected.map(
            ({ subject, fileKey, side, line, endLine, body }) => ({
              subject,
              fileKey,
              side,
              line,
              endLine,
              body,
            }),
          ),
        },
      );
      save(
        id,
        drafts(id).filter((thread) => !commentIds.includes(thread.id)),
      );
      return result;
    },
    reply: (threadId, body, parentReplyId) => {
      const id = reviewFor(threadId);
      return mutate(
        id,
        `/threads/${encodeURIComponent(threadId)}/replies`,
        "POST",
        { body, parentReplyId },
      );
    },
    reaction: (threadId, input) =>
      mutate(
        reviewFor(threadId),
        `/threads/${encodeURIComponent(threadId)}/reactions`,
        "POST",
        input,
      ),
    resolve: (threadId, resolved) => {
      const id = reviewFor(threadId);
      return mutate(
        id,
        `/threads/${encodeURIComponent(threadId)}/resolve`,
        "POST",
        { resolved },
      );
    },
    summary: (id, body) =>
      mutate(id, `/reviews/${encodeURIComponent(id)}/summary`, "PUT", { body }),
    note: (id, body) =>
      mutate(id, `/reviews/${encodeURIComponent(id)}/notes`, "POST", { body }),
    setPolicy: async (id, policy) => {
      const result = await mutate<Policy | { policy: Policy }>(
        id,
        `/reviews/${encodeURIComponent(id)}/policy`,
        "PUT",
        policy,
      );
      return "policy" in result ? result.policy : result;
    },
    requestReview: (id) =>
      mutate(
        id,
        `/reviews/${encodeURIComponent(id)}/request-review`,
        "POST",
        {},
      ),
  };
  return source;
}
