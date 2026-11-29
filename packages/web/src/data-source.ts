import type {
  NewComment,
  ReactionEmoji,
  NewReview,
  Policy,
  ReviewCheck,
  Review,
  ReviewDetail,
  Snapshot,
  SnapshotMetadata,
  Thread,
  Verdict,
} from "./types";
export interface DataSource {
  check(id: string): Promise<ReviewCheck>;
  snapshots(id: string): Promise<SnapshotMetadata[]>;
  getSnapshot(reviewId: string, snapshotId: string): Promise<Snapshot>;
  updateReview(id: string, input: Partial<NewReview>): Promise<ReviewDetail>;
  getPolicy(id: string): Promise<Policy>;
  setPolicy(id: string, policy: Policy): Promise<Policy>;
  listReviews(): Promise<Review[]>;
  createReview(input: NewReview): Promise<ReviewDetail>;
  getReview(id: string): Promise<ReviewDetail>;
  deleteReview(id: string): Promise<unknown>;
  capture(id: string): Promise<Snapshot>;
  comment(id: string, input: NewComment): Promise<Thread>;
  editComment(id: string, threadId: string, body: string, replyId?: string): Promise<unknown>;
  deleteComment(id: string, threadId: string, replyId?: string): Promise<unknown>;
  reply(
    threadId: string,
    body: string,
    parentReplyId?: string,
  ): Promise<unknown>;
  reaction(
    threadId: string,
    input: { replyId?: string; emoji: ReactionEmoji; active: boolean },
  ): Promise<unknown>;
  resolve(threadId: string, resolved: boolean): Promise<unknown>;
  summary(id: string, body: string, snapshotId?: string): Promise<unknown>;
  note(id: string, body: string): Promise<unknown>;
  submit(
    id: string,
    snapshotId: string,
    verdict: Verdict,
    commentIds: string[],
  ): Promise<unknown>;
  requestReview(id: string): Promise<unknown>;
  subscribe(
    onChange: (event: unknown) => void,
    onConnection: (connected: boolean) => void,
  ): () => void;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const payload =
    body ??
    (["POST", "PUT", "PATCH", "DELETE"].includes(method) ? {} : undefined);
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers:
      payload !== undefined
        ? { "Content-Type": "application/json" }
        : undefined,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const result = await response.json();
      message =
        typeof result.error === "string"
          ? result.error
          : result.error?.message || result.message || message;
    } catch {}
    throw new ApiError(message, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}
export const commentPath = (id: string, threadId: string) =>
  `/reviews/${encodeURIComponent(id)}/comments/${encodeURIComponent(threadId)}`;

export const localDataSource: DataSource = {
  check: (id) => request(`/reviews/${encodeURIComponent(id)}/check`),
  snapshots: (id) => request(`/reviews/${encodeURIComponent(id)}/snapshots?metadata=1`),
  getSnapshot: (reviewId, snapshotId) => request(`/snapshots/${encodeURIComponent(snapshotId)}?reviewId=${encodeURIComponent(reviewId)}`),
  updateReview: (id, input) =>
    request(`/reviews/${encodeURIComponent(id)}`, "PATCH", input),
  getPolicy: (id) => request(`/reviews/${encodeURIComponent(id)}/policy`),
  setPolicy: (id, policy) =>
    request(`/reviews/${encodeURIComponent(id)}/policy`, "PUT", policy),
  listReviews: () => request("/reviews"),
  createReview: (input) => request("/reviews", "POST", input),
  getReview: (id) => request(`/reviews/${encodeURIComponent(id)}`),
  deleteReview: (id) => request(`/reviews/${encodeURIComponent(id)}`, "DELETE"),
  capture: (id) =>
    request(`/reviews/${encodeURIComponent(id)}/capture`, "POST"),
  comment: (id, input) =>
    request(`/reviews/${encodeURIComponent(id)}/comments`, "POST", input),
  editComment: (id, threadId, body, replyId) => request(commentPath(id, threadId), "PATCH", { body, replyId }),
  deleteComment: (id, threadId, replyId) => request(commentPath(id, threadId), "DELETE", { replyId }),
  reply: (id, body, parentReplyId) =>
    request(`/threads/${encodeURIComponent(id)}/replies`, "POST", {
      body,
      parentReplyId,
    }),
  reaction: (id, input) =>
    request(`/threads/${encodeURIComponent(id)}/reactions`, "POST", input),
  resolve: (id, resolved) =>
    request(`/threads/${encodeURIComponent(id)}/resolve`, "POST", { resolved }),
  summary: (id, body, snapshotId) =>
    request(`/reviews/${encodeURIComponent(id)}/summary`, "PUT", { body, snapshotId }),
  note: (id, body) =>
    request(`/reviews/${encodeURIComponent(id)}/notes`, "POST", { body }),
  submit: (id, snapshotId, verdict, commentIds) =>
    request(`/reviews/${encodeURIComponent(id)}/submit`, "POST", {
      snapshotId,
      verdict,
      commentIds,
    }),
  requestReview: (id) =>
    request(`/reviews/${encodeURIComponent(id)}/request-review`, "POST"),
  subscribe: (onChange, onConnection) => {
    const events = new EventSource("/api/v1/events");
    events.onopen = () => onConnection(true);
    events.onerror = () => onConnection(false);
    events.onmessage = (e) => {
      try {
        onChange(JSON.parse(e.data));
      } catch {
        onChange(e.data);
      }
    };
    for (const name of [
      "project.added",
      "review.created",
      "snapshot.captured",
      "snapshot.ingested",
      "comment.drafted",
      "comment.edited",
      "comment.deleted",
      "review.submitted",
      "thread.replied",
      "thread.reacted",
      "thread.resolved",
      "review.updated",
      "review.archived",
      "review.deleted",
      "policy.updated",
      "summary.updated",
      "note.added",
      "review.requested",
      "feedback.acknowledged",
      "sync.reconciled",
      "producer.reassigned",
      "review.published",
    ])
      events.addEventListener(name, (e) => {
        try {
          onChange(JSON.parse((e as MessageEvent).data));
        } catch {
          onChange(null);
        }
      });
    return () => events.close();
  },
};
