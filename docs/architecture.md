# Architecture

Preflight reviews immutable Git snapshots before and after a branch is pushed. The local application owns Git capture; the hosted application stores uploaded snapshots and submitted history so review can continue while the producer machine is offline. A private review submission is separate from a public pull-request action.

## Package map

| Package | Responsibility | Start here |
| --- | --- | --- |
| `packages/core` | Local SQLite domain, Git capture, review policy, discussion, approvals, durable sync history | `src/index.ts`, `src/discussion.ts`, `src/inbox.ts` |
| `packages/server` | Loopback HTTP API, browser/agent authentication, SSE invalidation, hosted synchronization, web asset loading | `src/index.ts`, `src/sync.ts`, `src/assets.ts` |
| `packages/cli` | CLI entry point, daemon lifecycle, current-worktree review lookup, stdio MCP, agent hooks, executable packaging | `src/index.ts`, `src/daemon.ts`, `src/review.ts`, `src/mcp.ts`, `src/hooks.ts`, `scripts/build.ts` |
| `packages/web` | React review workspace, diff rendering, private discussion, hosted drafts, PR status/actions, native-app handoff | `src/App.tsx`, `src/DiffView.tsx`, `src/PrivateDiscussion.tsx`, `src/data-source.ts`, `src/hosted-data-source.ts` |
| `packages/hosted` | PostgreSQL domain and migrations, OAuth/pairing, hosted HTTP/MCP, forge adapters and publication | `src/index.ts`, `src/store.ts`, `src/migrations.ts`, `src/auth.ts`, `src/server.ts`, `src/forge*.ts` |
| `desktop` | Native application window, verified daemon bootstrap, system link handling and opt-in Claude Code terminal | `src/main.rs`, `src/terminal.rs`, `../scripts/package-desktop.ts` |
| `plugins` | Opt-in Claude and Codex skill/hook integration files | `plugins/README.md` and each provider directory |

The two domain stores share discussion validation from `packages/core/src/discussion.ts` and inbox projection from `packages/core/src/inbox.ts`. Hosted persistence is implemented separately; changing a domain field generally requires checking both stores, both HTTP/MCP surfaces, the web types, and synchronization.

## Local and hosted state

**Local:** `PreflightCore` stores JSON entities, events, sync bindings and frozen outbox operations in `$PREFLIGHT_HOME/preflight.sqlite` (default `~/.preflight`). The daemon binds `127.0.0.1` on port `4848` by default. `PREFLIGHT_HOME` and `PREFLIGHT_PORT` isolate development or test instances. Browser bootstrap exchanges a fragment token for an HttpOnly cookie; CLI/MCP uses a separate bearer token. Host/origin checks protect the local API. Authentication overrides body-supplied author fields, and agent responses filter out drafts. Local credentials and hosted pairing tokens are separate files, not sync payload fields.

**Hosted:** `HostedStore` persists reviews, snapshots, history, revisions, events, operation receipts, PR bindings and frozen publications in PostgreSQL. `HostedAuth` adds account, OAuth state, session and pairing tables. OAuth tokens are encrypted with a separate encryption key; pairing tokens are stored as hashes. Browser sessions represent the owner, producer credentials upload snapshots, and named agent credentials use the owner’s policy. The HTTP transport restricts producer credentials from acting as the browser owner. Repository access is checked through the forge adapter; private review ownership is distinct from access to a published history artifact.

Hosted domain mutations lock the review, require `expectedRevision`, and persist `operationId` plus a request hash and result. Retrying identical successful input replays its result; changing content under an existing operation ID fails. Public forge operations use dedicated receipt helpers and current-binding checks rather than pretending an external provider write is a normal revision mutation.

The web application chooses a data source through its bootstrap context. Local drafts live in SQLite. Hosted drafts live in browser storage under an owner/review key until a single atomic submission sends the selected comments and verdict. The hosted data source tracks server revisions and retains operation identity across retryable failures. SSE events invalidate cached views; they are not delivery acknowledgments.

## Snapshot and discussion lifecycle

1. Register a named branch/worktree and comparison base, or import a Bitbucket Cloud PR by URL. Local Git captures HEAD and merge base. For a PR, the daemon fetches the provider diff, verifies both commit references and stores source and destination provenance with the indexed files and lines. Reopening an unchanged active PR reuses its review and snapshot. Each later snapshot retains its own anchors.
2. Draft comments target one exact snapshot. Submitting a worktree review recaptures Git content. Submitting an imported PR review checks the latest saved snapshot and works offline. Hosted submission validates the stored current snapshot and the complete comment batch transactionally.
3. A submission records `comment`, `request_changes` or `approve`, its author, snapshot and selected comment IDs. Submitted original comment bodies and anchors remain immutable; replies append, resolution changes explicitly, and reactions are mutable desired state.
4. A local approval check captures current content again. Approval must apply to the exact current **committed** snapshot, with no unresolved submitted threads. A working-tree approval cannot satisfy the push check. Hosted checks cover the saved upload, not the producer’s current filesystem.

Discussion subjects are `line`, `file` and `review`; omitted `subject` means legacy `line`. Line anchors must exist on the chosen snapshot side. File comments require an existing file. File/review comments normalize `line` and `endLine` to `0`, `side` to `new`, and whole-review `fileKey` to an empty string; renderers and exports must branch on subject rather than display line zero.

Replies remain a flat stored array with optional `parentReplyId`; validation rejects duplicate reply IDs, missing/cross-thread parents and cycles. Private reactions use the finite set `👍 👎 ❤️ 🎉 🚀 👀`, keyed by emoji and author identity. Setting an already-active reaction or removing an absent one is a no-op. Agent replies/reactions respect `agentReply`; approval, resolution and publication have separate policy flags. Only agent replies are enabled by default.

Acknowledgments record exact submission IDs, author and session identity. Reading feedback, opening a handoff link, or receiving an event must not create an acknowledgment. The UI can show that feedback is available for an agent and show a receipt after explicit acknowledgment; it cannot infer that a running agent received or processed it.

## Synchronization

`packages/server/src/sync.ts` runs the opted-in sender on the local daemon and stores pairing credentials separately. Core outbox operations freeze the snapshot/history payload and expected remote revision when enqueued. They upload submitted history, replies, reactions, notes, summary and acknowledgments; human drafts, worktree paths and credentials are excluded. Imported legacy threads are excluded from sync.

A binding identifies the remote review, producer and producer generation. Reassignment invalidates stale writers. The sender records failures, blocks automatic retries for authorization/revision conflicts, and pulls remote state for reconciliation. Disabling sync pauses pending work rather than deleting it.

Reconciliation validates immutable snapshots and originals, merges appended replies, preserves explicit reaction removals and concurrent reaction changes, and imports acknowledgments without implying delivery. Remote state never retargets the local current Git snapshot. Conflicts retain durable pending work; explicit conflict resolution rebases a new operation on the observed remote revision, with a local/remote summary choice when needed. Do not replace these checks with last-write-wins updates.

## Forge boundary

`forge.ts` owns repository/branch verification and provider HTTP requests. `forge-status.ts` reads PR state, CI, reviewer decisions and available merge requirements. Working snapshots are distinguished from committed PR HEAD matches. Incomplete effective rules, check integration identity, or provider merge requirements remain unknown; a green individual check is not proof that a PR can merge.

`ForgeFeedbackPanel.tsx` displays public comments separately from private discussion. Importing selected public feedback creates an attributed, explicitly untrusted private note. It does not turn provider text into agent instructions or silently publish private comments.

Public comment/reply posting requires an owner browser session and an explicit preview. The signed preview binds the owner, review, PR binding, exact body, reply target, operation ID and expiry. Posting revalidates that context and the current PR binding. Receipt replay plus provider-visible comment markers support recovery after an uncertain response. Public reactions are explicit provider actions, using that provider’s supported reaction set; Bitbucket comment reactions are not exposed. Public action capability and private discussion capability must stay separate.

PR publication is another preview/confirm flow: verify a committed source HEAD and merge base, freeze selected submitted history, then create/update the PR description with a history link. Preflight does not push Git commits or merge pull requests. Published history is frozen and requires current repository read access; it is not an anonymous public dump. Preserve preview/receipt behavior when changing routes, and do not assume a PostgreSQL transaction can roll back an already-completed provider request.

## Agent and desktop integration

The Apple Silicon app wraps the compiled Bun daemon in a Tauri window bound to its verified loopback origin. Finder launch reuses existing daemon startup coordination. The native helper proves daemon ownership and returns the browser session over a pipe. Rust sets the HttpOnly cookie before navigation. A daemon started by the native app inherits the read end of a lifetime pipe. The kernel closes the app’s write end on quit or force-quit, and the daemon drains outstanding work. A previously running CLI or MCP daemon retains its own lifetime.

The local `/api/v1/agents` routes provide owner-only connections, prompts, conversations, SSE activity and proposal confirmation. Chat state and attribution live in local SQLite. API keys and ChatGPT sign-in grants use owner-only files under `PREFLIGHT_HOME`. Codex App Server and the Claude Agent SDK use dedicated runtime directories and scoped review tools. ChatGPT subscription requests use the plan's Responses API route with the signed-in account's model catalog. The subscription and OpenAI-compatible adapters rebuild context from the local conversation and expose the same scoped review tools. Provider-native session IDs are separate from Preflight chat IDs.

In-app tool calls can prepare actions for confirmation. The daemon rechecks snapshots, policy and targets before a transaction records the action and its receipt. Checkout patches are tested in a scratch directory and checked against the reviewed branch, HEAD and affected file contents before apply. On macOS, individually approved commands run in a disposable patched copy under a filesystem-restricted, network-disabled sandbox. Git capture and staging remain independent of the patch application.

Claude Code subscription handoff uses the installed Claude app or interactive Code binary with the user’s own sign-in. The opt-in plugin uses the handoff ID to request scoped data and propose writes. Hooks forward bounded state and tool names for linked sessions. Prompt text, command output and transcript paths are not copied into the activity feed. The native terminal runs the installed `claude` with the bundled Preflight plugin and an empty working directory.

Local MCP runs through `preflight mcp` over stdio and the authenticated daemon API. Hosted MCP uses `/mcp` with a paired agent credential. Both expose submitted feedback, explicit acknowledgment, scoped discussion, nested replies and reactions; hosted mutations also require operation identity and revision. Browser author fields must never become an agent impersonation mechanism.

The Changes widget reads submitted line threads scoped to the review, snapshot, and file. Its app-only posting tools use the local agent credential and the display name **Preflight app**. Posting a new comment submits that single line comment with the comment verdict. Posting a reply appends to the selected thread or reply. The daemon commits each operation and its retry receipt together in SQLite.

`packages/cli/src/hooks.ts` reads the local review database and matches feedback acknowledgments to agent name plus session. Session/prompt hooks report pending feedback, Stop can block on unacknowledged request-changes, and pre-tool push checks ask/deny according to local hook configuration. Hooks fail open under their short timeout. They notify on the next supported interaction; there is no background live-agent delivery service. Generated integration files are opt-in artifacts, not installation into personal host settings.

`HandoffPanel.tsx` and `handoff.ts` build bounded context for Claude, Codex and Cursor links and clipboard fallback. Context includes snapshot identity and submitted unresolved feedback, excludes drafts, and treats other authors’ text as data. Creating a handoff does not acknowledge feedback or authorize a public action. Native URL schemes and full host acceptance have separate verification limits documented in [handoff integrations](handoff-integrations.md).

## Commands and evidence

Run commands from the repository root:

```sh
bun install --frozen-lockfile
bun run dev                    # local daemon; built web assets are needed
bun packages/cli/src/index.ts add /absolute/repo --base main --scope committed
bun packages/cli/src/index.ts open
bun run typecheck
bun run test                   # PostgreSQL-dependent tests skip without the variable below
PREFLIGHT_TEST_DATABASE_URL=postgres://USER@127.0.0.1:PORT/TEST_DATABASE bun run test
bun run build                  # web build + embedded assets + dist/preflight; signs on macOS
bun run test:e2e                # compiled local application browser flows
PREFLIGHT_TEST_DATABASE_URL=postgres://USER@127.0.0.1:PORT/TEST_DATABASE bun run test:hosted-browser
bun run start:hosted            # requires configured hosted environment and built web assets
```

Use a dedicated test database. See [.env.example](../.env.example), [deployment](deployment.md), [API](api.md), and [verification](verification.md) for configuration, contracts and retained evidence. Tests live beside each package’s implementation; browser fixtures are under `tests/` and `packages/web/`.

Live provider OAuth/write acceptance, personal agent-host installation and public deployment have not been completed. A passing mocked provider test, local PostgreSQL test or compiled browser flow must not be reported as those outcomes. This document maps the current implementation; it is not a release or deployment approval.
