import type { AgentMetadata } from "../../server/src/agent-contract";
import type { BitbucketReviewSource } from "../../core/src/index";
import type { CommentRevision } from "../../core/src/comment-revisions";

export type Scope = "committed" | "working";
export type Verdict = "comment" | "request_changes" | "approve";
export type DiffFile = {
  key: string;
  path: string;
  oldPath?: string;
  status: string;
  diff: string;
  lines: {
    side: "old" | "new";
    line: number;
    text: string;
    type: "context" | "add" | "delete";
  }[];
};
export type Snapshot = {
  source?: BitbucketReviewSource;
  id: string;
  reviewId: string;
  hash: string;
  scope: Scope;
  head: string;
  base: string;
  createdAt: string;
  files: DiffFile[];
};
export type SnapshotMetadata = Omit<Snapshot, "files"> & {
  files: Pick<DiffFile, "key" | "path">[];
};
export type ReactionEmoji = "👍" | "👎" | "❤️" | "🎉" | "🚀" | "👀";
export type Reaction = {
  agent?: AgentMetadata;
  emoji: ReactionEmoji;
  authorKind: string;
  authorName: string;
  createdAt: string;
};
export type Reply = {
  agent?: AgentMetadata;
  parentReplyId?: string;
  reactions?: Reaction[];
  revisions?: CommentRevision[];
  id: string;
  body: string;
  authorName?: string;
  authorKind?: string;
  createdAt: string;
};
export type Thread = {
  agent?: AgentMetadata;
  subject?: "line" | "file" | "review";
  reactions?: Reaction[];
  revisions?: CommentRevision[];
  id: string;
  reviewId: string;
  snapshotId: string;
  fileKey: string;
  side: "old" | "new";
  line: number;
  endLine?: number;
  body: string;
  authorKind: string;
  authorName: string;
  state: "draft" | "submitted";
  resolved: boolean;
  replies: Reply[];
  createdAt: string;
};
export type InboxState =
  "needs_review" | "waiting_on_agent" | "approved" | "stale";
export type Review = {
  source?: BitbucketReviewSource;
  forgeBinding?: {
    repository?: { provider: "github" | "bitbucket"; fullName: string };
    pullRequestId?: number;
    url?: string;
  } | null;
  owner?: string;
  inboxState?: InboxState;
  openThreadCount?: number;
  lastActivity?: string;
  latestVerdict?: Verdict | null;
  revision?: number;
  repository?: {
    provider: "github" | "bitbucket";
    id: string;
    fullName: string;
  };
  id: string;
  repoPath: string;
  repoIdentity?: string;
  branch: string;
  baseRef: string;
  scope: Scope;
  title: string;
  status: string;
  latestSnapshotId: string;
  summary: string;
  summarySnapshotId?: string | null;
  summaryAgent?: AgentMetadata;
  createdAt: string;
  updatedAt: string;
};
export type ReviewDetail = Review & {
  acknowledgments?: {
    id?: string;
    authorKind: string;
    authorName: string;
    sessionId?: string | null;
    submissionIds: string[];
    createdAt: string;
  }[];
  snapshot: Snapshot;
  threads: Thread[];
  notes: { id: string; body: string; createdAt: string }[];
  submissions: {
    authorKind?: string;
    authorName?: string;
    id: string;
    snapshotId: string;
    verdict: string;
    createdAt: string;
  }[];
};
export type NewReview = {
  cwd: string;
  baseRef: string;
  scope: Scope;
  title?: string;
};
export type NewComment = {
  subject?: "line" | "file" | "review";
  snapshotId: string;
  fileKey: string;
  side: "old" | "new";
  line: number;
  endLine?: number;
  body: string;
};
export type Policy = {
  agentReply: boolean;
  agentResolve: boolean;
  agentApprove: boolean;
  agentPublish: boolean;
};

export type ReviewCheck = {
  ok: boolean;
  reviewId: string;
  snapshotId: string;
  reason: string;
  status: string;
};
export type WorkspaceContext = {
  mode: "local" | "hosted";
  authenticated: boolean;
  user?: { id: string; name: string };
  providers?: ("github" | "bitbucket")[];
};
export type SyncConfig = {
  enabled: boolean;
  remoteUrl: string;
  remoteReviewId: string;
  producerId: string;
  producerGeneration: number;
  revision: number;
};
export type PendingUpload = {
  id: string;
  attempts: number;
  lastError?: string | null;
  state: string;
};
export type SyncState = {
  pullError?: string | null;
  config: SyncConfig | null;
  pending: PendingUpload[];
  credentialConfigured?: boolean;
  syncState?: {
    revision: number | null;
    conflict: boolean;
    remoteSummary?: string;
  };
};
