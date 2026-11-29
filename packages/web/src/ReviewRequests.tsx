import { useEffect, useState } from 'react';
import { ArrowUpRight, GitPullRequest, RefreshCw } from 'lucide-react';
import { providerNames, type PersonalReviewRequests, type ConnectionProvider } from './connections';
import type { ReviewDetail } from "./types";
import { request } from './data-source';
import { BitbucketPullRequest } from "./BitbucketPullRequest";
import { bitbucketConnectionPath } from "./LocalBitbucketConnection";
import './connections.css';

export function ReviewRequests({ provider, project, search, localBitbucket = false, onImport, heading = "Needs my review" }: { provider: ConnectionProvider; project?: string; search?: string; heading?: string; localBitbucket?: boolean; onImport: (review: ReviewDetail) => void }) {
  const [feed, setFeed] = useState<PersonalReviewRequests>();
  const [error, setError] = useState('');
  const [prInput, setPrInput] = useState("");
  const [openedPr, setOpenedPr] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    request<PersonalReviewRequests>(localBitbucket ? bitbucketConnectionPath + '/review-requests' : '/connections/review-requests').then(result => {
      if (current) setFeed(result);
    }).catch(err => { if (current) setError(err.message || 'Review requests are unavailable.'); });
    return () => { current = false; };
  }, [attempt, localBitbucket]);
  const loading = !feed && !error;
  const query = (search || '').trim().toLowerCase();
  const rows = feed?.requests.filter(pr =>
    (!project || pr.repository.toLowerCase() === project.toLowerCase()) &&
    (!query || (pr.repository + ' #' + pr.number + ' ' + pr.title).toLowerCase().includes(query))
  );
  return <section className="connection-feed" aria-label="Provider review requests">
    <header><h3>{heading}</h3><button aria-label="Refresh review requests" title="Refresh review requests" className="icon-button" disabled={loading} onClick={() => { setFeed(undefined); setError(''); setAttempt(attempt + 1); }}><RefreshCw size={15} /></button></header>
    {localBitbucket && <form className="open-bitbucket-pr" onSubmit={e => { e.preventDefault(); setOpenedPr(prInput.trim()); }}>
      <input type="url" aria-label="Bitbucket pull request URL" placeholder="Paste a Bitbucket pull request URL…" required value={prInput} onChange={e => setPrInput(e.target.value)} />
      <button className="button small" disabled={!prInput.trim()}>Open PR</button>
    </form>}
    {openedPr && <BitbucketPullRequest url={openedPr} onImport={onImport} onClose={() => setOpenedPr("")} />}
    {error && <p role="alert">{error}</p>}
    {loading && <p className="muted" role="status">Loading review requests…</p>}
    {rows?.map(pr => {
      const content = <><GitPullRequest size={16} /><span><strong>{pr.title}</strong><small>{pr.repository} #{pr.number}</small></span></>;
      return localBitbucket
        ? <button type="button" className="connection-pr" key={pr.url} onClick={() => setOpenedPr(pr.url)}>{content}</button>
        : <a className="connection-pr" key={pr.url} href={pr.url} target="_blank" rel="noreferrer noopener">{content}<ArrowUpRight size={14} /></a>;
    })}
    {feed && !rows?.length && !feed.partial && <p>{project || query ? 'No matching review requests.' : 'No pending review requests.'}</p>}
    {feed?.partial && <p className="muted" role="status">Some results were unavailable. Check {providerNames[provider]} for the full list.</p>}
  </section>;
}
