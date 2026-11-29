export const agentTasks = {
  review: {label: 'Private review', prompt: 'Review the saved diff for actionable bugs and explain the overall impact. Cite exact paths and lines. Propose private findings for the reviewer to confirm.'},
  walkthrough: {label: 'PR walkthrough', prompt: 'Explain what changed and which parts of the pull request deserve attention. Propose a private summary and any actionable findings.'},
  summary: {label: 'Summarize changes', prompt: 'Explain what changed, why it matters, and what the reviewer should check. Propose a private summary.'},
  comment: {label: 'Comment and reply', prompt: 'Propose actionable private findings and replies grounded in the saved diff and submitted discussion. Avoid duplicate findings.'},
  chat: {label: 'Chat about this review', prompt: 'Answer questions about the saved diff and submitted review feedback. Explain tradeoffs and identify gaps in the evidence.'},
  address: {label: 'Address feedback', prompt: 'Inspect the submitted feedback and propose one combined patch that addresses it. Suggest validation for the changed behavior.'},
} as const;

export type AgentTask = keyof typeof agentTasks;
export type AgentConnectionKind = 'codex' | 'claude' | 'compatible';
export type AgentConnection = {
  id: string;
  kind: AgentConnectionKind;
  name: string;
  model?: string;
  baseUrl?: string;
  hasKey: boolean;
  toolCalling?: boolean;
  codexAuth?: 'connected' | 'disconnected' | 'pending' | 'failed';
};

export type AgentSettings = {
  connections: AgentConnection[];
  prompts: Record<AgentTask, {default: string; override: string | null}>;
};

export type AgentToolCall = {id: string; name: string; state: 'running' | 'done' | 'failed'; detail?: string};
export type AgentMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model?: string;
  toolCalls?: AgentToolCall[];
};

export type AgentProposalKind = 'summary' | 'finding' | 'reply' | 'reaction' | 'patch' | 'command';
export type AgentProposal = {
  id: string;
  kind: AgentProposalKind;
  title: string;
  preview: string;
  status: 'pending' | 'approved' | 'declined' | 'running' | 'failed';
  model?: string;
  output?: string;
};

export type AgentChat = {
  id: string;
  reviewId: string;
  snapshotId: string;
  task: AgentTask;
  connectionId: string;
  connectionName: string;
  messages: AgentMessage[];
  proposals: AgentProposal[];
  status: 'idle' | 'running' | 'completed' | 'stopped' | 'interrupted' | 'failed';
  updatedAt: string;
  model?: string;
  error?: string;
  handoffId?: string;
  externalSessionId?: string;
  externalLinked?: boolean;
  resumeAvailable?: boolean;
  activity?: AgentToolCall[];
};

export type AgentMetadata = {model?: string; connectionName: string};
