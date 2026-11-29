# Next-agent handoff

Checkpoint: **17 November 2026**, workspace
`/Users/stephenradford/Sites/preflight`.

## Current outcome

Preflight is an implemented local-first review desk with a compiled Bun CLI,
shared React UI, SQLite local state, and PostgreSQL hosted mode. This iteration
refines its interface and expands discussion, agent handoff and PR context.

The user asked for Linear/Codex/GitHub-inspired consistency, a generated logo,
cohesive icons, subtle motion, clearer navigation, and collapsible panels.
They then requested private review/chat handoff, file/review comments, nested
replies, reactions, forge discussion, CI/merge gates and reviewer decisions.
Local branches also need private Approve/Request changes feedback available to
the working agent/session.

The explicit handoff decision is **open the chosen tool with context ready**,
not automatically launch work. Keep that distinction when extending this feature.

## Implemented behavior

| Area | Current behavior and entry points |
| --- | --- |
| Navigation | Collapsible project sidebar, grouped inbox, attention filter and clean review URLs. Files and Notes toggle independently. Narrow screens use modal drawers. See `ReviewSidebar.tsx`, `App.tsx` and `components.tsx`. |
| Identity | Approved Offset mark and silver app icon, seven workspace SVG glyphs and Lucide utility controls. See `public/brand/`, `public/icons/` and `docs/brand/imagegen.md`. |
| Private discussion | Line, file and review subjects; drafts become visible to agents only on submission; bounded nested replies; actor-owned reactions. `core/src/discussion.ts`, `PrivateDiscussion.tsx`, `discussion-utils.ts`. |
| Agent receipt | Private Approve/Request changes works without a pushed branch or PR. Feedback is ready through MCP/hooks until explicitly acknowledged; receipts retain agent and session. Core/store acknowledgement records, `cli/src/hooks.ts`, `App.tsx`. |
| Ask agent | Editable private review/chat/address-feedback context; native Codex/Claude/Cursor links; exact snapshot and latest verdict; submitted unresolved threads only; full-copy fallback for oversized context. `handoff.ts`, `HandoffPanel.tsx`. |
| PR context | Hosted linking verifies source repository/branch/HEAD. Status shows checks, available gates, conflicts and reviewer decisions; incomplete readiness remains unknown. `forge-status.ts`, `ForgeStatusPanel.tsx`. |
| Public discussion | Attributed forge comments; explicit import into private notes; capability-gated replies/reactions; public PR comments with exact preview and explicit Post. `forge-actions.ts`, `ForgeFeedbackPanel.tsx`. |
| Preview integrity | Signed, expiring tokens bind public comments/replies to their exact destination/content. Server receipts and provider markers prevent duplicate retries. `hosted/src/server.ts`, `store.ts`, `forge-actions.ts`. |
| Sync | SQLite → PostgreSQL → SQLite preserves subjects, reply parents, reaction additions/removals and explicit acknowledgements. Drafts are excluded. |

Hosted PR features require configured provider sign-in. Local mode remains
usable for private reviews and points to hosted sync for PR context. No merge or
CI-rerun action was added. GitHub supports replies to inline review comments;
Bitbucket reactions are unavailable through its supported API.

## Verification and evidence

The integrated suite passed **106 tests / 550 assertions** using a dedicated
PostgreSQL instance. Later focused regressions cover preview-token binding and
the final UI refinements. Root/web typechecks and the signed macOS arm64 build
passed. Three compiled-app flows cover normal review, scoped discussion and
agent acknowledgement, and a large diff. The actual hosted browser flow uses
real PostgreSQL with mocked identity/forge responses.

Independent browser verification passed 27 expanded workflow checks, 18
focused reaction/dialog checks, and 3 final public-preview checks. The parent
also reran the final compiled scoped-feedback flow and 11 provider/HTTP
regressions (77 assertions) successfully. Read `docs/verification.md` for the detailed
record rather than treating all these results as live-provider acceptance.

Useful retained evidence (ignored by Git):

- `test-results/review-workspace/results.json`
- `test-results/review-workspace/refinements-results.json`
- `test-results/review-workspace/public-preview-results.json`
- `test-results/review-workspace/review-desktop-dark.png`
- `test-results/review-workspace/handoff-mobile-dark.png`
- `test-results/review-workspace/theme-token-evidence.json`
- `test-results/compiled-final/` for the latest focused compiled-app run.

Local logs from this checkpoint are under `/tmp/preflight-final-*.log`. They are
ephemeral; source tests and the verification record are the reproducible evidence.
The isolated PostgreSQL instance on port 55484 was stopped after testing. Do not
assume it is running, or connect tests to an unrelated database.

## Fixes worth preserving

- PNGs must stay binary through disk loading, embedded base64 encoding and
  runtime decoding. The compiled-app test compares the logo bytes to the source.
- Native panel close/Escape/backdrop restores opener focus. Shared modal focus
  trapping includes anchors so the native-app handoff link is reachable.
- Async forge loads are keyed/guarded against stale responses from another
  review. Comment reads can remain useful when status information is unavailable.
- The reaction picker previously disappeared when a delayed scroll event arrived
  after opening. Focus now prevents scrolling and subsequent scrolls reposition
  the popup rather than dismissing it.
- Notifications previously covered mobile handoff actions. Modal layering is
  above the toast; browser checks hit-test both footer controls.
- A working snapshot's Git HEAD alone cannot prove its uncommitted changes are
  on the PR. Same-name CI checks also cannot prove the required integration ran.
- A PR can be relinked between preview and posting. Preserve both the signed
  preview binding and the store's locked current-binding check.
- Syntax highlighting updates asynchronously after theme changes. Direct dark
  rendering and settled switching use the correct token palette; the measured
  transition settled by 250ms. Waiting for `color-scheme` alone captured a
  misleading intermediate frame. Do not apply screenshot-only CSS fixes.

## Known limits and useful next work

There is no known unfinished implementation item from the requested UI/discussion
scope at this checkpoint. The most useful next acceptance work is external:

1. Configure disposable GitHub/Bitbucket OAuth applications and verify real
   account access, PR checks, public reply/comment permissions, and retry behavior
   when the user authorizes live provider writes.
2. Verify a harmless native composer prefill in installed Codex, Claude and
   Cursor without sending it. Documentation and installed handlers were checked;
   native end-to-end opening was not exercised.
3. Install the generated integration into an explicitly chosen host only when
   asked, then validate its lifecycle hooks and session acknowledgements. Hook
   schemas differ by host; automatic notification is not a universal capability.
4. Validate Linux/container deployment in an environment with a working Docker
   runtime. Docker here was incomplete; parsed Compose is not runtime acceptance.

Tauri, GitLab, stack visualization, native Windows and live channels remain later
milestones. Do not silently expand into these while fixing a small issue.

## How to resume

Read `AGENTS.md`, inspect current files/status, and choose the smallest relevant
entry point from the architecture guide. At this checkpoint the repository had
no commit history or remote and the implementation was untracked. Preserve it;
do not use cleanup/reset commands that could discard the project. No commit,
push, publication, deployment or personal host setting changes were made.

Use the user's current Astra preference for delegated work. Give workers precise
ownership, keep the parent responsible for integration, and reuse existing
passing results where inputs are unchanged. Finish with outcome, verification
and material limits; do not describe mocks as real external acceptance.
