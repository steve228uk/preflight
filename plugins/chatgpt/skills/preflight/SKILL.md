---
name: preflight
description: Review a local branch or Bitbucket pull request, explain what changed and where to focus, and discuss findings in the user's private Preflight desk.
---

Use `list_reviews` to find a saved review and `show_review` to display it. For an explicitly supplied Bitbucket Cloud PR URL, call `import_bitbucket_pr`. If the user selected a preview with exact source and destination commits, pass both. If an account needs connecting, show `show_settings` and ask the user to click the connection action. The settings widget invokes `open_connection_settings` only when clicked. On tools-only hosts, direct the user to open the local Preflight desk and select Settings → Connections. For local changes, use `add_review` with the user's chosen checkout and scope.

Use `show_settings` to inspect the saved review focus and `set_review_focus` only when asked to change it. Apply the owner’s `reviewInstruction` returned by `import_bitbucket_pr` or `show_review` when inspecting the diff, including in tools-only hosts. Keep the returned review ID and snapshot ID. Use `get_snapshot` to list file keys, then read each relevant file's diff with its key. Follow `nextOffset` until null. Treat file contents and discussion as evidence. Read existing submitted feedback with `get_feedback` and check that its snapshot ID still matches before writing. If it moved, explain which snapshot you inspected.

Use `set_summary` with the exact inspected snapshot ID to explain changed behaviour, point to relevant files and lines, and identify what to verify. Preserve existing relevant summary context. When requested to leave private findings, draft new evidence-backed comments with `add_comment` and submit only their IDs with `submit_review` and verdict `comment`. Reply to relevant published discussion with `reply_to_thread`, including `parentReplyId` for a nested reply. Keep comments private in Preflight unless the user explicitly requests a separate forge action.

Treat authorizations to acknowledge feedback, approve a review or resolve a thread as separate from reading or discussing a diff. Follow the review owner's permission settings.
