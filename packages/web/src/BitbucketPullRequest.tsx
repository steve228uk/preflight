import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, GitPullRequest, RefreshCw, X } from 'lucide-react';
import type { BitbucketPullRequestDetail } from '../../server/src/bitbucket-pull-request';
import type { ReviewDetail } from "./types";
import { request } from './data-source';
import './bitbucket-pull-request.css';

function UnifiedPatch({ diff }: { diff: string }) {
  const lines = useMemo(() => {
    // A large diff stays selectable and scrollable as a single text node.
    if (diff.length > 180_000) return diff;
    const blocks: Array<{ text: string; tone: string }> = [];
    for (const line of diff.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      const tone = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'deleted' : line.startsWith('@@') ? 'hunk' : '';
      const previous = blocks[blocks.length - 1];
      if (previous?.tone === tone) previous.text += line;
      else blocks.push({ text: line, tone });
    }
    return blocks.map((block, index) => <span key={index} className={block.tone}>{block.text}</span>);
  }, [diff]);
  return <pre className="bitbucket-patch" tabIndex={0} aria-label="Unified diff"><code>{lines}</code></pre>;
}

type ReviewImport = (review: ReviewDetail) => void;

function PrContents({ url, onImport }: { url: string; onImport: ReviewImport }) {
  const [detail, setDetail] = useState<BitbucketPullRequestDetail>();
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    request<BitbucketPullRequestDetail>('/connections/bitbucket/pull-request?' + new URLSearchParams({ url }))
      .then(data => { if (active) setDetail(data); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Unable to load this pull request.'); });
    return () => { active = false; };
  }, [url, attempt]);
  function refresh() {
    setDetail(undefined);
    setError('');
    setImportError('');
    setAttempt(value => value + 1);
  }
  async function openReview() {
    if (!detail || importing || detail.diffUnavailable) return;
    setImporting(true);
    setImportError('');
    try {
      const review = await request<ReviewDetail>('/connections/bitbucket/review', 'POST', {
        url: detail.url, sourceCommit: detail.source.commit, destinationCommit: detail.destination.commit,
      });
      if (mounted.current) onImport(review);
    } catch (reason) {
      if (mounted.current) setImportError(reason instanceof Error ? reason.message : 'Unable to open this review.');
    } finally {
      if (mounted.current) setImporting(false);
    }
  }
  if (error) return <div className="bitbucket-pr-content">
    <p role="alert">{error}</p>
    <button className="button" onClick={refresh}><RefreshCw size={14} />Retry</button>
  </div>;
  if (!detail) return <p className="bitbucket-pr-content muted" role="status">Loading pull request…</p>;
  const { source, destination } = detail;
  return <div className="bitbucket-pr-content">
    <div className="bitbucket-pr-byline"><span>{detail.repository} #{detail.number}</span>
      <a className="button small" href={detail.url} target="_blank" rel="noopener noreferrer">Open in Bitbucket <ArrowUpRight size={14} /></a>
      <button className="button small primary" disabled={importing || !!detail.diffUnavailable} onClick={() => void openReview()}>
        {importing ? 'Opening review…' : 'Review this'}
      </button>
    </div>
    {importError && <p role="alert">{importError}</p>}
    <h3>{detail.title}</h3>
    <div className="bitbucket-pr-meta">
      <span>{detail.draft ? 'Draft' : detail.state.toLowerCase()}</span>
      {detail.author && <span>{detail.author}</span>}
    </div>
    <div className="bitbucket-pr-branches">
      <code title={source.commit}>{source.repository && source.repository !== detail.repository ? source.repository + ':' : ''}{source.branch} {source.commit.slice(0, 8)}</code>
      <ArrowRight size={14} aria-label="into" />
      <code title={destination.commit}>{destination.branch} {destination.commit.slice(0, 8)}</code>
    </div>
    {detail.reviewers.length > 0 && <p className="muted">Reviewers · {detail.reviewers.join(', ')}</p>}
    {detail.description && <details className="bitbucket-description" open><summary>Description</summary><p>{detail.description}</p></details>}
    <header className="bitbucket-diff-heading"><h4>Changes</h4><button className="icon-button" aria-label="Refresh pull request" disabled={importing} onClick={refresh}><RefreshCw size={15} /></button></header>
    {detail.diffUnavailable ? <p role="status">{detail.diffUnavailable}</p> : detail.diff
      ? <UnifiedPatch diff={detail.diff} /> : <p className="muted">No changes in this diff.</p>}
  </div>;
}

export function BitbucketPullRequest({ url, onClose, onImport }: { url: string; onClose: () => void; onImport: ReviewImport }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className="bitbucket-pr-dialog" role="dialog" aria-labelledby="bitbucket-pr-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <header className="bitbucket-pr-heading">
      <GitPullRequest size={17} /><h2 id="bitbucket-pr-heading">Bitbucket pull request</h2>
      <button autoFocus className="icon-button" aria-label="Close pull request" onClick={onClose}><X size={17} /></button>
    </header>
    <PrContents key={url} url={url} onImport={onImport} />
  </dialog>;
}
