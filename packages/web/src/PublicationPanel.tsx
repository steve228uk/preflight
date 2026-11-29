import { MarkdownEditor } from "./MarkdownEditor";
import { SummaryMarkdown } from "./SummaryMarkdown";
import { useEffect, useId, useState, useRef } from "react";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  FileCode2,
  GitPullRequest,
  Link2,
  LoaderCircle,
  LockKeyhole,
  X,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import { useModalFocus } from "./components";
import { request } from "./data-source";
import { DiffView } from "./DiffView";
import { ThreadCard } from "./PrivateDiscussion";
import { shortDate, threadLocation } from "./review-utils";
import type { ReviewDetail, Snapshot, Thread } from "./types";
type Repository = {
  provider: "github" | "bitbucket";
  id: string;
  fullName: string;
};
type Publication = {
  id: string;
  reviewId: string;
  repository: Repository;
  snapshot: Snapshot;
  snapshots?: Snapshot[];
  submissions: ReviewDetail["submissions"];
  threads: Thread[];
  summary: string;
  createdAt: string;
};
type Preview = {
  previewToken: string;
  plan: {
    repository: Repository;
    sourceRepository: Repository;
    branch: string;
    base: string;
    head: string;
    title: string;
    pullRequestId?: number;
  };
  history: { snapshotId: string; submissionIds: string[]; summary: string };
};
export function PublicationPanel({
  review,
  onChanged,
}: {
  review: ReviewDetail;
  onChanged: () => void;
}) {
  const historySummaryId = useId();
  const [open, setOpen] = useState(false),
    [title, setTitle] = useState(review.title),
    [target, setTarget] = useState(
      review.repository?.fullName ?? review.repoPath,
    ),
    [base, setBase] = useState("main"),
    [pr, setPr] = useState(""),
    [summary, setSummary] = useState(review.summary),
    [selected, setSelected] = useState<string[]>(
      review.submissions.map((s) => s.id),
    ),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState<{
      publicationUrl: string;
      pullRequest: { url: string; created: boolean };
    } | null>(null),
    [history, setHistory] = useState<Publication[]>([]);
  useEffect(() => {
    request<Publication[]>(
      `/reviews/${encodeURIComponent(review.id)}/publications`,
    )
      .then(setHistory)
      .catch(() => {});
  }, [review.id, review.revision, result]);
  const modalRef = useRef<HTMLElement>(null);
  useModalFocus(
    modalRef,
    () => {
      if (!busy) setOpen(false);
    },
    open,
  );
  const previewPublication = async () => {
    setBusy(true);
    setError("");
    try {
      const repositories = await request<Repository[]>(
        `/repositories?fullName=${encodeURIComponent(target.trim())}`,
      );
      if (!repositories.length)
        throw new Error("Repository could not be found.");
      setPreview(
        await request(
          `/reviews/${encodeURIComponent(review.id)}/publish/preview`,
          "POST",
          {
            repository: repositories[0],
            expectedRevision: review.revision,
            operationId: crypto.randomUUID(),
            base: base.trim(),
            title: title.trim(),
            ...(pr ? { pullRequestId: Number(pr) } : {}),
            snapshotId: review.snapshot.id,
            submissionIds: selected,
            summary,
          },
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const publish = async () => {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      setResult(
        await request(
          `/reviews/${encodeURIComponent(review.id)}/publish`,
          "POST",
          { previewToken: preview.previewToken },
        ),
      );
      setOpen(false);
      setPreview(null);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="publication-panel">
      <div className="section-heading">
        <GitPullRequest size={17} />
        <h2>Pull request publication</h2>
      </div>
      <p className="muted">
        Choose which submitted feedback to attach as an immutable review
        history. Preview the exact destination before publishing.
      </p>
      <button
        className="button small"
        disabled={review.snapshot.scope !== "committed"}
        onClick={() => {
          setOpen(true);
          setPreview(null);
          setError("");
        }}
      >
        <GitPullRequest size={14} />
        Prepare pull request
      </button>
      {review.snapshot.scope !== "committed" && (
        <p className="form-hint">
          Publish a committed snapshot after pushing its reviewed commit.
        </p>
      )}
      {result && (
        <div className="publication-success">
          <Check size={15} />
          <span>
            {result.pullRequest.created
              ? "Pull request created."
              : "Review history attached."}
          </span>
          <a href={result.pullRequest.url} target="_blank" rel="noreferrer">
            Open pull request <ExternalLink size={12} />
          </a>
          <a href={result.publicationUrl}>Review history</a>
        </div>
      )}
      {history.map((item) => (
        <a
          className="publication-history"
          key={item.id}
          href={`/publications/${encodeURIComponent(item.id)}`}
        >
          <Link2 size={14} />
          <span>
            {item.repository.fullName} · {item.snapshot.hash.slice(0, 7)}
          </span>
          <time>{shortDate(item.createdAt)}</time>
          <ExternalLink size={12} />
        </a>
      ))}
      {open && (
        <div className="modal-backdrop">
          <section
            ref={modalRef}
            className="modal publication-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="publish-title"
          >
            <div className="modal-heading">
              <h2 id="publish-title">
                {preview ? "Confirm publication" : "Prepare pull request"}
              </h2>
              <button
                className="icon-button"
                disabled={busy}
                aria-label="Close publication"
                onClick={() => setOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            {error && (
              <p className="sync-error" role="alert">
                {error}
              </p>
            )}
            {preview ? (
              <>
                <dl className="publication-facts">
                  <div>
                    <dt>Action</dt>
                    <dd>
                      {preview.plan.pullRequestId
                        ? `Attach review to pull request #${preview.plan.pullRequestId}`
                        : "Create pull request"}
                    </dd>
                  </div>
                  <div>
                    <dt>Destination</dt>
                    <dd>{preview.plan.repository.fullName}</dd>
                  </div>
                  <div>
                    <dt>Branches</dt>
                    <dd>
                      {preview.plan.branch} → {preview.plan.base}
                    </dd>
                  </div>
                  <div>
                    <dt>Reviewed commit</dt>
                    <dd>
                      <code>{preview.plan.head}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Title</dt>
                    <dd>{preview.plan.title}</dd>
                  </div>
                  <div>
                    <dt>Included reviews</dt>
                    <dd>
                      {preview.history.submissionIds.length} submitted reviews
                    </dd>
                  </div>
                </dl>
                <div className="publication-summary">
                  <strong>History summary</strong>
                  {preview.history.summary ? <SummaryMarkdown text={preview.history.summary} /> : <p>No summary included.</p>}
                </div>
                <p className="form-hint">
                  This creates a frozen history link on{" "}
                  {preview.plan.repository.provider === "github"
                    ? "GitHub"
                    : "Bitbucket"}
                  . Publishing does not push code.
                </p>
                <div className="modal-actions">
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => setPreview(null)}
                  >
                    Back
                  </button>
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() => void publish()}
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={15} />
                    ) : (
                      <GitPullRequest size={15} />
                    )}
                    Publish to{" "}
                    {preview.plan.repository.provider === "github"
                      ? "GitHub"
                      : "Bitbucket"}
                  </button>
                </div>
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void previewPublication();
                }}
              >
                <label>
                  Destination repository
                  <input
                    required
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder="owner/repository"
                  />
                </label>
                <label>
                  Pull request title
                  <input
                    autoFocus
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <div className="form-grid">
                  <label>
                    Destination branch
                    <input
                      required
                      value={base}
                      onChange={(e) => setBase(e.target.value)}
                    />
                  </label>
                  <label>
                    Existing pull request{" "}
                    <span className="muted">optional</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      placeholder="Create new"
                      value={pr}
                      onChange={(e) => setPr(e.target.value)}
                    />
                  </label>
                </div>
                <label htmlFor={historySummaryId}>History summary</label>
                <MarkdownEditor id={historySummaryId} label="History summary" value={summary} onChange={setSummary} />
                <fieldset className="publication-selection">
                  <legend>Submitted reviews to include</legend>
                  {review.submissions.length ? (
                    review.submissions.map((sub) => (
                      <label key={sub.id}>
                        <input
                          type="checkbox"
                          checked={selected.includes(sub.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, sub.id]
                                : selected.filter((id) => id !== sub.id),
                            )
                          }
                        />
                        <span>
                          {sub.verdict.replaceAll("_", " ")} ·{" "}
                          {shortDate(sub.createdAt)}
                        </span>
                        <code>{sub.snapshotId.slice(-8)}</code>
                      </label>
                    ))
                  ) : (
                    <p className="muted">
                      No submitted feedback. The selected snapshot and summary
                      will be included.
                    </p>
                  )}
                </fieldset>
                <footer>
                  <button
                    type="button"
                    className="button"
                    onClick={() => setOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    className="button primary"
                    disabled={
                      busy || !title.trim() || !base.trim() || !target.trim()
                    }
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={14} />
                    ) : (
                      <GitPullRequest size={14} />
                    )}
                    Preview publication
                  </button>
                </footer>
              </form>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
export function PublicationView({ id }: { id: string }) {
  const [data, setData] = useState<Publication | null>(null),
    [error, setError] = useState(""),
    [fileIndex, setFileIndex] = useState(0),
    [snapshotId, setSnapshotId] = useState<string | null>(null);
  useEffect(() => {
    request<Publication>(`/publications/${encodeURIComponent(id)}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <main className="sign-in-page">
        <LockKeyhole />
        <h1>History unavailable</h1>
        <p>{error}</p>
        <a href="/reviews" className="button">
          Back to reviews
        </a>
      </main>
    );
  if (!data)
    return (
      <main className="sign-in-page">
        <LoaderCircle className="spin" />
        Loading published history…
      </main>
    );
  const snapshots = data.snapshots?.length ? data.snapshots : [data.snapshot];
  const activeSnapshot =
    snapshots.find((s) => s.id === snapshotId) ?? data.snapshot;
  const file = activeSnapshot.files[fileIndex];
  return (
    <main className="published-page">
      <header>
        <a href="/reviews" className="publication-home">
          <BrandMark decorative />
          <span>Preflight</span>
        </a>
        <a href="/reviews" className="text-button">
          <ArrowLeft size={14} />
          Inbox
        </a>
        <span className="pill">
          <LockKeyhole size={11} />
          Immutable history
        </span>
      </header>
      <div className="published-heading">
        <div className="eyebrow">PUBLISHED REVIEW HISTORY</div>
        <h1>{data.repository.fullName}</h1>
        <p>
          Snapshot <code>{data.snapshot.hash.slice(0, 12)}</code> ·{" "}
          {shortDate(data.createdAt)}
        </p>
      </div>
      {data.summary && (
        <section className="published-summary">
          <h2>Summary</h2>
          <SummaryMarkdown text={data.summary} />
        </section>
      )}
      <section className="published-reviews">
        <h2>Submitted reviews</h2>
        {data.submissions.map((sub) => (
          <div key={sub.id} className="activity-row">
            <Check size={14} />
            {sub.verdict.replaceAll("_", " ")}
            <time>{shortDate(sub.createdAt)}</time>
          </div>
        ))}
      </section>
      <section className="published-diff">
        <header>
          <FileCode2 size={15} />
          <select
            aria-label="Published snapshot"
            value={activeSnapshot.id}
            onChange={(e) => {
              setSnapshotId(e.target.value);
              setFileIndex(0);
            }}
          >
            {snapshots.map((snapshot) => (
              <option key={snapshot.id} value={snapshot.id}>
                Snapshot {snapshot.hash.slice(0, 7)}
              </option>
            ))}
          </select>
          <select
            aria-label="Published file"
            value={fileIndex}
            onChange={(e) => setFileIndex(Number(e.target.value))}
          >
            {activeSnapshot.files.map((file, index) => (
              <option key={file.key} value={index}>
                {file.path}
              </option>
            ))}
          </select>
          <span className="pill">Read-only</span>
        </header>
        {data.threads
          .filter(
            (thread) =>
              thread.snapshotId === activeSnapshot.id &&
              (thread.subject === "review" ||
                (thread.subject === "file" && thread.fileKey === file?.key)),
          )
          .map((thread) => (
            <div key={thread.id} className="published-scoped-thread">
              <p className="thread-location">
                {threadLocation(thread, activeSnapshot.files)}
              </p>
              <PublishedThread thread={thread} />
            </div>
          ))}
        {file ? (
          <DiffView
            file={file}
            layout="unified"
            theme={
              document.documentElement.dataset.theme === "dark"
                ? "dark"
                : "light"
            }
            anchor={null}
            composer={null}
            threads={data.threads.filter(
              (t) =>
                t.snapshotId === activeSnapshot.id && t.fileKey === file.key,
            )}
            renderThread={(thread) => <PublishedThread thread={thread} />}
          />
        ) : (
          <p className="muted">No text changes in this snapshot.</p>
        )}
      </section>
      {data.threads.some((t) => t.snapshotId !== data.snapshot.id) && (
        <section className="published-reviews">
          <h2>Earlier snapshot discussion</h2>
          {data.threads
            .filter((t) => t.snapshotId !== data.snapshot.id)
            .map((thread) => (
              <div key={thread.id}>
                <p className="thread-location">
                  {threadLocation(
                    thread,
                    (data.snapshots ?? []).find(
                      (item) => item.id === thread.snapshotId,
                    )?.files ?? [],
                  )}
                </p>
                <PublishedThread thread={thread} />
              </div>
            ))}
        </section>
      )}
    </main>
  );
}
function PublishedThread({ thread }: { thread: Thread }) {
  return <ThreadCard thread={thread} />;
}
