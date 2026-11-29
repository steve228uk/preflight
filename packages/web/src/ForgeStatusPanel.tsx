import { useEffect, useRef, useState } from "react";
import {
  Check,
  CircleHelp,
  ExternalLink,
  GitPullRequest,
  Link2,
  RefreshCw,
  X,
  Clock3,
} from "lucide-react";
import { request } from "./data-source";
import type { ReviewDetail } from "./types";
export type ForgeBinding = {
  repository: { provider: "github" | "bitbucket"; fullName: string };
  pullRequestId: number;
  url?: string;
};
export type ForgeStatus = {
  binding: ForgeBinding | null;
  pullRequest?: {
    title: string;
    url: string;
    state: string;
    draft: boolean;
    head: string;
    base: string;
    mergeability: string;
    mergeState?: string;
  } | null;
  checks: { id: string; name: string; state: string; url?: string }[];
  reviewers: { id: string; name: string; state: string }[];
  gates: { label: string; state: string; detail?: string }[];
  canMerge: boolean | null;
  capabilities: { reply: boolean; comment: boolean; reactions: boolean };
};
const words = (value?: string | null) =>
  value ? value.replace(/[_-]/g, " ") : "Unknown";
function StatusIcon({ state }: { state: string }) {
  const value = state.toLowerCase();
  if (
    [
      "success",
      "passed",
      "pass",
      "approved",
      "mergeable",
      "complete",
      "completed",
      "met",
    ].includes(value)
  )
    return <Check className="added" size={14} />;
  if (
    [
      "failure",
      "failed",
      "blocked",
      "conflicting",
      "conflicts",
      "changes_requested",
      "declined",
      "fail",
      "unmet",
    ].includes(value)
  )
    return <X className="deleted" size={14} />;
  if (
    ["pending", "queued", "in_progress", "requested", "running"].includes(value)
  )
    return <Clock3 className="muted" size={14} />;
  return <CircleHelp className="muted" size={14} />;
}
export function ForgeStatusPanel({
  review,
  onChanged,
}: {
  review: ReviewDetail;
  onChanged: () => void;
}) {
  const [data, setData] = useState<ForgeStatus | null>(null),
    [url, setUrl] = useState(""),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const operation = useRef<{ url: string; id: string } | null>(null);
  const generation = useRef(0);
  const load = async () => {
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const result = await request<ForgeStatus>(
        `/reviews/${encodeURIComponent(review.id)}/forge-status`,
      );
      if (current === generation.current) setData(result);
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
  const link = async () => {
    const value = url.trim();
    if (!value) return;
    if (operation.current?.url !== value)
      operation.current = { url: value, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      await request(
        `/reviews/${encodeURIComponent(review.id)}/forge-link`,
        "POST",
        { url: value, operationId: operation.current.id },
      );
      setUrl("");
      operation.current = null;
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="forge-status-panel">
      <div className="section-heading">
        <GitPullRequest size={16} />
        <h2>Pull request status</h2>
        <button
          className="icon-button"
          aria-label="Refresh pull request status"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={14} className={loading ? "spin" : ""} />
        </button>
      </div>
      {error && (
        <p className="sync-error" role="alert">
          {error}
        </p>
      )}
      {loading && !data && (
        <p className="muted">Loading pull request status…</p>
      )}
      {data?.binding && data.pullRequest && (
        <>
          <a
            className="forge-pr-title"
            href={data.pullRequest.url}
            target="_blank"
            rel="noreferrer"
          >
            {data.pullRequest.title}
            <ExternalLink size={13} />
          </a>
          <p className="muted">
            {data.binding.repository.fullName} #{data.binding.pullRequestId} ·{" "}
            {data.pullRequest.draft ? "Draft" : words(data.pullRequest.state)} ·{" "}
            {data.pullRequest.head} → {data.pullRequest.base}
          </p>
          <div className="forge-status-row">
            <StatusIcon state={data.pullRequest.mergeability} />
            <strong>Mergeability</strong>
            <span>
              {words(data.pullRequest.mergeability)}
              {data.pullRequest.mergeState
                ? ` · ${words(data.pullRequest.mergeState)}`
                : ""}
            </span>
          </div>
          <p className="forge-merge-summary">
            {data.canMerge === true
              ? "Provider reports this pull request can be merged."
              : data.canMerge === false
                ? "Provider reports this pull request cannot be merged yet."
                : "Merge readiness is unknown. Check the pull request for provider requirements."}
          </p>
          <h3>Required gates</h3>
          {data.gates?.length ? (
            data.gates.map((gate, index) => (
              <div className="forge-status-row" key={`${gate.label}:${index}`}>
                <StatusIcon state={gate.state} />
                <div>
                  <strong>{gate.label}</strong>
                  {gate.detail && <small>{gate.detail}</small>}
                </div>
                <span>{words(gate.state)}</span>
              </div>
            ))
          ) : (
            <p className="muted">No required gate information is available.</p>
          )}
          <h3>Checks</h3>
          {data.checks?.length ? (
            data.checks.map((check) => (
              <div className="forge-status-row" key={check.id}>
                <StatusIcon state={check.state} />
                {check.url ? (
                  <a href={check.url} target="_blank" rel="noreferrer">
                    {check.name}
                    <ExternalLink size={11} />
                  </a>
                ) : (
                  <strong>{check.name}</strong>
                )}
                <span>{words(check.state)}</span>
              </div>
            ))
          ) : (
            <p className="muted">No checks were reported.</p>
          )}
          <h3>Reviewers and approvals</h3>
          {data.reviewers?.length ? (
            data.reviewers.map((reviewer) => (
              <div className="forge-status-row" key={reviewer.id}>
                <StatusIcon state={reviewer.state} />
                <strong>{reviewer.name}</strong>
                <span>{words(reviewer.state)}</span>
              </div>
            ))
          ) : (
            <p className="muted">No reviewer information was reported.</p>
          )}
        </>
      )}
      {!data?.binding && (
        <form
          className="forge-link-form"
          onSubmit={(event) => {
            event.preventDefault();
            void link();
          }}
        >
          <p className="muted">
            Link an existing GitHub or Bitbucket pull request. Preflight
            verifies that it matches this repository and snapshot.
          </p>
          <label>
            Pull request URL
            <input
              type="url"
              required
              placeholder="https://github.com/owner/repo/pull/123"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <button className="button small" disabled={busy || !url.trim()}>
            <Link2 size={14} />
            {busy ? "Linking…" : "Link pull request"}
          </button>
        </form>
      )}
    </section>
  );
}
