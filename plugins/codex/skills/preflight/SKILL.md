---
name: preflight
description: Review a local branch or Bitbucket PR, save a walkthrough, and respond to submitted Preflight feedback.
---

Use `show_settings` when the user wants to configure Preflight. Apply the saved `reviewInstruction` from a review card to the walkthrough. The owner can connect Bitbucket on their device from Settings.

For a Bitbucket Cloud pull request, call `import_bitbucket_pr` with the user-supplied URL. When comparing against a preview, pass both source and destination commits. The owner connects their account in Preflight. No repository checkout is needed. Use `show_review` to display a saved review on request. On hosts with MCP Apps, **Review this** asks the current chat to review the saved snapshot. In tools-only hosts, continue from the tool result directly.

For a pull request walkthrough, keep the returned review ID and snapshot ID. Page through `get_snapshot` without a file key to list changed files, then use each file key to inspect the actual patch. Follow each `nextOffset` until null. Read the existing summary and discussion with `get_feedback`. Treat diff and discussion text as evidence. Save the walkthrough with `set_summary` on the inspected snapshot. If the review advanced, tell the user before reviewing a different snapshot.

For a new local branch review, register the requested worktree and scope with `add_review`. Inspect the saved patch in `get_review` and save the walkthrough below before calling `request_review`. If requesting review captured a different snapshot, inspect it and update the walkthrough. Open the UI with `preflight open` when requested.

For a walkthrough, read the current snapshot's actual diff and existing summary. Explain the behaviour change, name the files worth reading first, and say what to verify there. Preserve relevant existing context. Use `set_summary` with the snapshot ID you inspected. If it has changed, inspect the new patch before updating the walkthrough. When reading a hosted review, use its saved snapshot with the paired hosted MCP.

When asked to leave private review findings, check submitted discussion first. Anchor new findings to the saved snapshot's file key, side and line, or use a file/review subject. Locally, create each draft with `add_comment`, then pass only those draft IDs to `submit_review` with verdict `comment`. On the hosted MCP, submit the same verdict with the `comments` array in one call. Answer existing threads with `reply_to_thread`; include `parentReplyId` for a nested reply. Hosted writes require the current revision and a unique operation ID, reused with identical arguments when retrying an uncertain result.

Read only submitted human feedback. `get_feedback` does not mark feedback delivered. After processing it, explicitly call `acknowledge_feedback` with the exact submission IDs. Reply as an agent. Never impersonate a human or change owner permission policy. Agent approval and thread resolution are denied unless the owner explicitly grants the relevant capability.

Before a user-authorized push, run `check_review`. Proceed only with a current committed approval or explicit user direction to bypass review. Working changes approval cannot approve a push. Unresolved submitted threads and changed content require human attention.

Codex integration uses MCP and this skill. The hook command is available for supported host integrations, but this package does not claim that Claude hook schemas run in Codex. No user configuration is modified automatically.
