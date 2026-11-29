# UI refinement — 17 November 2026

The direction combines Linear's restrained workspace styling with the code and conversation hierarchy of Codex and GitHub reviews. It preserves Preflight's existing workflow and transport boundaries.

## Baseline review

Fresh Chrome captures covered the inbox, review, notes panel, and overview in light and dark themes at desktop and mobile sizes. The visual fixture contained five reviews, four files, and two threads.

The baseline showed competing blue-tinted surfaces, repeated status labels in grouped inbox rows, inconsistent icon sizing, small secondary metadata, a tall review header, and a mobile notes overlay without a clear backdrop. Inline conversations used enough padding to displace substantial code in a split view.

## Design choices

- Navigation, the work area and inspectors use flat neutral surfaces in both themes. Blue marks the primary action, focus and selection. Amber icons flag reviews needing attention. Buttons and inputs have subtle depth. File changes and verdicts retain their own colours and labels.
- System sans-serif for controls and metadata; monospace for code and references. Readable secondary labels take priority over decorative density.
- Seven custom workspace glyphs use a shared 20-unit grid and inherit the control colour. Lucide covers utility controls and file/review statuses.
- The approved Offset silhouette is available as a material app tile and a flat monochrome mark. See the [production vectors and source artwork](brand/imagegen.md).
- Short control, dialog, and drawer transitions communicate interaction. Code content remains steady, and reduced-motion preferences take precedence.
- The sidebar expands to show projects and their reviews. The inbox groups reviews by status, and each group can be collapsed. Opening a review keeps the list within reach while the diff scrolls independently.

## Workspace and discussion

- Repository navigation replaces the generic Workspace breadcrumb. Passive server/connection labels are removed; errors remain visible when an operation needs attention.
- Files and Notes are independently collapsible. Narrow screens use native modal drawers with Escape/backdrop dismissal and focus restoration. Overview sections can be collapsed.
- Ask agent prepares an editable private-review, chat, or feedback prompt for Codex, Claude, or Cursor. It includes the selected snapshot, latest submitted verdict, and unresolved submitted discussion. Drafts and bootstrap credentials are excluded. Opening a tool never sends a prompt or acknowledges feedback.
- File, line, and entire-review comments share the private draft/submission flow. Replies preserve their parent and use bounded indentation. Reactions express the current actor's desired state.
- Local approval/change requests remain private. Receipts name an agent and session only after explicit acknowledgement; configured hooks surface pending feedback at the next interaction.
- Hosted PR status distinguishes checks, reviewer decisions, available merge gates, conflicts, and unknown coverage. Provider feedback stays attributed; public comments/replies require an exact outgoing preview and explicit Post action. Bitbucket's retry reference is disclosed in that preview.

## Evidence

The initial refinement passed 42 browser checks across desktop, tablet, and mobile in both themes, including contrast samples, reduced motion, PNG loading, native notes dismissal, and focus restoration. Expanded workspace checks cover repository filtering, panel controls, scoped comments, nested replies, reactions, agent receipts, handoff editing/encoding/copy/fallback, and explicit public previews. Screenshots and machine-readable results are retained under `test-results/ui-refinement/` and `test-results/review-workspace/`.

The compiled-binary browser suite additionally exercises actual local persistence and agent-token reads: private drafts stay hidden, both comment scopes submit, nested replies/reactions persist, and a named agent/session acknowledgement appears in the UI. The hosted browser test uses actual PostgreSQL persistence while identity and provider responses are mocked.

See [verification record](verification.md) for final counts. Browser fixtures do not establish live OAuth, actual public posting, or native desktop-link acceptance.
