export type InboxState = 'needs_review' | 'waiting_on_agent' | 'approved' | 'stale';
export type InboxProjection = {
  inboxState: InboxState;
  openThreadCount: number;
  lastActivity: string;
  latestVerdict: 'comment' | 'request_changes' | 'approve' | null;
  latestSubmissionSnapshotId: string | null;
  latestSubmissionMatchesSnapshot: boolean;
};
type SubmissionSummary = {snapshotId:string;verdict:'comment'|'request_changes'|'approve';createdAt:string};
type ThreadSummary = {state:'draft'|'submitted';resolved:boolean};

/** Stored-state projection only; freshness means the last captured snapshot, never an implicit Git read. */
export function projectInbox(input:{latestSnapshotId:string|null;updatedAt:string;submissions:SubmissionSummary[];threads:ThreadSummary[];lastEventAt?:string;lastRequest?:{snapshotId:string;createdAt:string}|null}):InboxProjection {
  const latest=[...input.submissions].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).at(-1);
  const openThreadCount=input.threads.filter(thread=>thread.state==='submitted'&&!thread.resolved).length;
  const matches=!!latest&&latest.snapshotId===input.latestSnapshotId;
  const requested=!!input.lastRequest&&input.lastRequest.snapshotId===input.latestSnapshotId&&(!latest||input.lastRequest.createdAt>latest.createdAt);
  let inboxState:InboxState='needs_review';
  if(requested)inboxState='needs_review';
  else if(latest&&!matches)inboxState='stale';
  else if(latest&&(latest.verdict==='request_changes'||openThreadCount>0))inboxState='waiting_on_agent';
  else if(latest?.verdict==='approve')inboxState='approved';
  return {inboxState,openThreadCount,lastActivity:[input.updatedAt,input.lastEventAt??'',latest?.createdAt??''].sort().at(-1)!,latestVerdict:latest?.verdict??null,latestSubmissionSnapshotId:latest?.snapshotId??null,latestSubmissionMatchesSnapshot:matches};
}
