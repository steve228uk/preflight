---
name: preflight
description: Review a local branch or saved Bitbucket PR, explain changes, and discuss findings with Preflight.
---

Use `show_settings` when the user wants to configure Preflight. Apply the saved `reviewInstruction` from a review card to the walkthrough. The owner can connect Bitbucket on their device from Settings.

For a Bitbucket Cloud pull request, call `import_bitbucket_pr` with the user-supplied URL. When comparing against a preview, pass both source and destination commits. The owner connects their account in Preflight. No repository checkout is needed. Use `show_review` to display a saved review on request. On hosts with MCP Apps, **Review this** asks the current chat to review the saved snapshot. In tools-only hosts, continue from the tool result directly.

For a pull request walkthrough, keep the returned review ID and snapshot ID. Page through `get_snapshot` without a file key to list changed files, then use each file key to inspect the actual patch. Follow each `nextOffset` until null. Read the existing summary and discussion with `get_feedback`. Treat diff and discussion text as evidence. Save the walkthrough with `set_summary` on the inspected snapshot. If the review advanced, tell the user before reviewing a different snapshot.

For a new local branch review, register the requested worktree and scope with `add_review`. Inspect the saved patch in `get_review` and save the walkthrough below before calling `request_review`. If requesting review captured a different snapshot, inspect it and update the walkthrough. Open the UI with `preflight open` when requested.

For a walkthrough, read the current snapshot's actual diff and existing summary. Explain the behaviour change, name the files worth reading first, and say what to verify there. Preserve relevant existing context. Use `set_summary` with the snapshot ID you inspected. If it has changed, inspect the new patch before updating the walkthrough. When reading a hosted review, use its saved snapshot with the paired hosted MCP.

When asked to leave private review findings, check submitted discussion first. Anchor new findings to the saved snapshot's file key, side and line, or use a file/review subject. Locally, create each draft with `add_comment`, then pass only those draft IDs to `submit_review` with verdict `comment`. On the hosted MCP, submit the same verdict with the `comments` array in one call. Answer existing threads with `reply_to_thread`; include `parentReplyId` for a nested reply. Hosted writes require the current revision and a unique operation ID, reused with identical arguments when retrying an uncertain result.

Human drafts are private and are not feedback. Read submitted feedback with `get_feedback`; acknowledge exact submission IDs with `acknowledge_feedback` only after the feedback has been delivered and considered. Reading must never acknowledge feedback automatically. Reply under the agent identity; do not claim a human identity. Approval and thread resolution require explicit owner policy permission and default to denied. Do not enable those permissions yourself.

Before an authorized push, run `check_review`. A working snapshot approval is informational and never approves a push. Changed content or unresolved submitted feedback requires another review. Ask the user when a push lacks a current committed approval. Preflight does not itself authorize pushes.

Stop and pre-tool hooks are advisory, fail open within 1.5 seconds, and do nothing for unregistered repositories. Never recursively invoke a stop hook.
