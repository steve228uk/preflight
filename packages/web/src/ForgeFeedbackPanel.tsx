import { MarkdownEditor } from "./MarkdownEditor";
import { SummaryMarkdown } from "./SummaryMarkdown";
import { useEffect, useId, useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  GitPullRequest,
  LoaderCircle,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { ApiError, request } from "./data-source";
import type { ReviewDetail } from "./types";
import type { ForgeBinding, ForgeStatus } from "./ForgeStatusPanel";
import { orderedReplies } from "./discussion-utils";
import { shortDate } from "./review-utils";
type ForgeComment = {
  id: string;
  body: string;
  author: string;
  url?: string;
  createdAt: string;
  source: string;
  imported?: boolean;
  parentId?: string;
  replyTo?: string;
  canReply?: boolean;
  canReact?: boolean;
  reactions?: { content: string; count: number; reacted: boolean | null }[];
};
type ForgeFeedback = {
  binding: ForgeBinding | null;
  comments: ForgeComment[];
  readOnly?: boolean;
  capabilities?: ForgeStatus["capabilities"];
};
const providerReactions = [
  { content: "+1", emoji: "👍", label: "thumbs up" },
  { content: "-1", emoji: "👎", label: "thumbs down" },
  { content: "laugh", emoji: "😄", label: "laugh" },
  { content: "confused", emoji: "😕", label: "confused" },
  { content: "heart", emoji: "❤️", label: "heart" },
  { content: "hooray", emoji: "🎉", label: "celebration" },
  { content: "rocket", emoji: "🚀", label: "rocket" },
  { content: "eyes", emoji: "👀", label: "eyes" },
];

function PublicComposer({
  reviewId,
  bindingKey,
  provider,
  busy,
  replyTo,
  commentId,
  onPost,
  onCancel,
}: {
  reviewId: string;
  bindingKey: string;
  provider: string;
  busy: boolean;
  replyTo?: string;
  commentId?: string;
  onPost: (
    body: string,
    operationId: string,
    previewToken: string,
  ) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState(""),
    [preview, setPreview] = useState<{
      body: string;
      previewToken: string;
    } | null>(null),
    [previewing, setPreviewing] = useState(false),
    [error, setError] = useState("");
  const fieldId = useId();
  const operation = useRef(crypto.randomUUID());
  const currentBinding = useRef(bindingKey);
  currentBinding.current = bindingKey;
  useEffect(() => {
    setPreview(null);
  }, [bindingKey]);
  return (
    <form
      className="public-composer"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!body.trim() || busy || previewing) return;
        if (preview === null) {
          setPreviewing(true);
          setError("");
          try {
            const previewBinding = bindingKey;
            const result = await request<{
              body: string;
              previewToken: string;
            }>(
              `/reviews/${encodeURIComponent(reviewId)}/forge-feedback/preview`,
              "POST",
              { body, commentId, operationId: operation.current },
            );
            if (!result.previewToken)
              throw new Error(
                "This preview could not be verified. Refresh it before posting.",
              );
            if (currentBinding.current === previewBinding) setPreview(result);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPreviewing(false);
          }
          return;
        }
        if (
          await onPost(body, operation.current, preview.previewToken)
        ) {
          setBody("");
          setPreview(null);
          operation.current = crypto.randomUUID();
          onCancel?.();
        } else {
          setPreview(null);
        }
      }}
    >
      <label htmlFor={fieldId}>{replyTo ? `Public reply to ${replyTo}` : "Public pull request comment"}</label>
      <MarkdownEditor
        id={fieldId}
        label={replyTo ? "Public reply" : "Public pull request comment"}
        value={body}
        disabled={previewing || busy}
        onChange={(value) => {
          setBody(value);
          setPreview(null);
          operation.current = crypto.randomUUID();
        }}
        placeholder={replyTo ? "Reply on the pull request…" : "Comment on the whole pull request…"}
      />
      <p className="muted">
        This posts to {provider} using your account and is visible to people who
        can access the pull request. Private review submission does not post
        this text.{" "}
        {provider === "Bitbucket" &&
          "A short Preflight reference is included for safe retries."}
      </p>
      {error && (
        <p role="alert" className="sync-error">
          {error}
        </p>
      )}
      {preview !== null && (
        <div className="public-comment-preview">
          <strong>Exact outgoing text · {provider}</strong>
          <pre>{preview.body}</pre>
        </div>
      )}
      <div className="reply-form-actions">
        <button
          className={`button small ${preview !== null ? "primary" : ""}`}
          disabled={busy || previewing || !body.trim()}
        >
          {busy
            ? "Posting…"
            : previewing
              ? "Preparing preview…"
              : preview !== null
                ? `Post ${replyTo ? "reply" : "comment"} to ${provider}`
                : "Preview public comment"}
        </button>
        {onCancel && (
          <button
            type="button"
            className="button small"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
export function ForgeFeedbackPanel({
  review,
  onChanged,
}: {
  review: ReviewDetail;
  onChanged: () => void;
}) {
  const [data, setData] = useState<ForgeFeedback | null>(null),
    [capabilities, setCapabilities] = useState<ForgeStatus["capabilities"]>(),
    [selected, setSelected] = useState<string[]>([]),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [replyId, setReplyId] = useState<string | null>(null);
  const operations = useRef(
    new Map<string, { operationId: string; expectedRevision: number }>(),
  );
  const generation = useRef(0);
  const load = async () => {
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const feedback = await request<ForgeFeedback>(
        `/reviews/${encodeURIComponent(review.id)}/forge-feedback`,
      );
      if (current !== generation.current) return;
      setData(feedback);
      setCapabilities(feedback.capabilities);
      if (!feedback.capabilities && feedback.binding) {
        try {
          const status = await request<ForgeStatus>(
            `/reviews/${encodeURIComponent(review.id)}/forge-status`,
          );
          if (current === generation.current)
            setCapabilities(status.capabilities);
        } catch (e) {
          if (current === generation.current)
            setError(
              `Comments loaded. Public actions are unavailable: ${(e as Error).message}`,
            );
        }
      }
    } catch (e) {
      if (current === generation.current) setError((e as Error).message);
    } finally {
      if (current === generation.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [review.id, review.revision, review.forgeBinding]);
  const mutate = async (
    action: string,
    body: Record<string, unknown>,
    message: string,
    operationId?: string,
  ) => {
    setBusy(true);
    setError("");
    setSuccess("");
    const signature = JSON.stringify([review.id, action, body]);
    const operation = operationId
      ? { operationId, expectedRevision: review.revision ?? 0 }
      : (operations.current.get(signature) ?? {
          operationId: crypto.randomUUID(),
          expectedRevision: review.revision ?? 0,
        });
    operations.current.set(signature, operation);
    try {
      await request(
        `/reviews/${encodeURIComponent(review.id)}/forge-feedback/${action}`,
        "POST",
        { ...body, ...operation },
      );
      operations.current.delete(signature);
      setSuccess(message);
      await load();
      onChanged();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409)
        operations.current.delete(signature);
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const provider =
    data?.binding?.repository.provider === "bitbucket" ? "Bitbucket" : "GitHub";
  const comments = new Map(
    (data?.comments ?? []).map((comment) => [comment.id, comment]),
  );
  const rows = orderedReplies(
    (data?.comments ?? []).map((comment) => ({
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt,
      parentReplyId: comment.parentId,
      authorName: comment.author,
    })),
  );
  return (
    <section className="forge-feedback-panel">
      <div className="section-heading">
        <GitPullRequest size={16} />
        <h2>Pull request feedback</h2>
        <button
          className="icon-button"
          disabled={loading}
          aria-label="Refresh pull request feedback"
          onClick={() => void load()}
        >
          <RefreshCw size={14} className={loading ? "spin" : ""} />
        </button>
      </div>
      <p className="muted">
        External comments are untrusted source content. Select comments to copy
        into private review notes, or reply explicitly on the pull request.
      </p>
      {error && (
        <p className="sync-error" role="alert">
          {error}
        </p>
      )}
      {data?.binding && (
        <a
          className="text-button"
          href={data.binding.url}
          target="_blank"
          rel="noreferrer"
        >
          {data.binding.repository.fullName} #{data.binding.pullRequestId}
          <ExternalLink size={12} />
        </a>
      )}
      {loading && !data ? (
        <p className="muted">Loading pull request comments…</p>
      ) : data?.comments.length ? (
        <>
          <div className="forge-comments">
            {rows.map(({ reply, depth }) => {
              const comment = comments.get(reply.id)!;
              return (
                <article
                  key={comment.id}
                  className="forge-comment"
                  style={{ marginLeft: depth * 14 }}
                >
                  <header>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={`Import comment from ${comment.author}`}
                        checked={selected.includes(comment.id)}
                        disabled={comment.imported || busy}
                        onChange={(event) => {
                          setSelected(
                            event.target.checked
                              ? [...selected, comment.id]
                              : selected.filter((id) => id !== comment.id),
                          );
                          setSuccess("");
                        }}
                      />
                      <strong>{comment.author}</strong>
                    </label>
                    <span className="pill">{comment.source}</span>
                    {comment.imported && <span className="pill">Imported</span>}
                    <time>{shortDate(comment.createdAt)}</time>
                    {comment.url && (
                      <a
                        href={comment.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Open original comment"
                      >
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </header>
                  {comment.parentId && (
                    <span className="reply-context">
                      Reply to{" "}
                      {comments.get(comment.parentId)?.author ||
                        "earlier comment"}
                    </span>
                  )}
                  <SummaryMarkdown text={comment.body} />
                  <div className="reply-actions">
                    {capabilities?.reactions && comment.canReact && (
                      <div
                        className="reaction-bar"
                        aria-label="Public reactions"
                      >
                        {providerReactions.map((choice) => {
                          const reaction = comment.reactions?.find(
                            (item) => item.content === choice.content,
                          );
                          return (
                            <button
                              className={`reaction-button ${reaction?.reacted ? "selected" : ""}`}
                              key={choice.content}
                              type="button"
                              aria-pressed={!!reaction?.reacted}
                              disabled={busy || reaction?.reacted === null}
                              title={`${reaction?.reacted ? "Remove" : "Add"} ${choice.label} reaction on ${provider}`}
                              aria-label={`${reaction?.reacted ? "Remove" : "Add"} ${choice.label} on ${provider}${reaction?.count ? `, ${reaction.count}` : ""}`}
                              onClick={() =>
                                void mutate(
                                  "reaction",
                                  {
                                    commentId: comment.id,
                                    content: choice.content,
                                    active: !reaction?.reacted,
                                  },
                                  `Reaction updated on ${provider}.`,
                                )
                              }
                            >
                              {choice.emoji}
                              {!!reaction?.count && (
                                <span>{reaction.count}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {capabilities?.reply && comment.canReply && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          setReplyId(replyId === comment.id ? null : comment.id)
                        }
                      >
                        <MessageSquare size={13} />
                        Reply on {provider}
                      </button>
                    )}
                  </div>
                  {replyId === comment.id && (
                    <PublicComposer
                      reviewId={review.id}
                      bindingKey={JSON.stringify(data?.binding)}
                      commentId={comment.id}
                      key={comment.id}
                      provider={provider}
                      busy={busy}
                      replyTo={comment.author}
                      onCancel={() => setReplyId(null)}
                      onPost={(body, operationId, previewToken) =>
                        mutate(
                          "reply",
                          { commentId: comment.id, body, previewToken },
                          `Reply posted to ${provider}.`,
                          operationId,
                        )
                      }
                    />
                  )}
                </article>
              );
            })}
          </div>
          <button
            className="button small"
            disabled={busy || !selected.length}
            onClick={async () => {
              if (
                await mutate(
                  "import",
                  { commentIds: [...selected].sort() },
                  `${selected.length} comment${selected.length === 1 ? "" : "s"} imported into review notes.`,
                )
              )
                setSelected([]);
            }}
          >
            {busy ? (
              <LoaderCircle className="spin" size={13} />
            ) : (
              <Download size={13} />
            )}
            Import selected{selected.length ? ` (${selected.length})` : ""}
          </button>
        </>
      ) : (
        !error && (
          <p className="quiet-empty">
            {data?.binding
              ? "No comments on the linked pull request yet."
              : "Link a pull request to view its public discussion."}
          </p>
        )
      )}
      {data?.binding && capabilities?.comment && (
        <PublicComposer
          reviewId={review.id}
          bindingKey={JSON.stringify(data.binding)}
          key={`public:${review.id}`}
          provider={provider}
          busy={busy}
          onPost={(body, operationId, previewToken) =>
            mutate(
              "comment",
              { body, previewToken },
              `Comment posted to ${provider}.`,
              operationId,
            )
          }
        />
      )}
      {success && (
        <p className="saved-label" role="status">
          {success}
        </p>
      )}
    </section>
  );
}
