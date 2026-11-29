# Open a coding tool with review context ready

Verified on 17 November 2026. Handoff prepares a composer for the user to inspect and send. It must not submit a prompt, start an agent, install a plugin, or change host configuration.

**Summarize with agent** prepares a request to read the selected patch, explain what changed, point out files or lines worth checking, and save a walkthrough in the private review summary. The prepared request supplies the inspected snapshot ID to `set_summary`, so a simultaneous new snapshot invalidates the write. In **Ask agent**, **Comment and reply in Preflight** prepares a separate task to add private findings and reply to submitted threads. Both tasks require a connected local or hosted Preflight MCP to write back. Without a connection, the prompt asks the tool to return the draft in chat.

## Supported desktop links

Construct query parameters with `URLSearchParams` or `encodeURIComponent`; never interpolate unescaped review text.

| Tool | Supported URL | Workspace selection | Limits and behavior |
| --- | --- | --- | --- |
| Claude Code in Claude Desktop | `claude://code/new?q=<context>&folder=<absolute-path>` | `folder` sets the requested local working directory; Claude always asks the user to confirm it. Omit when no local path is known. | Composer prefill. Claude documents truncation at roughly 14,000 prompt characters, so reject oversized handoffs before opening. The `file` parameter is accepted but currently unsupported. |
| Codex desktop | `codex://threads/new?prompt=<context>&path=<absolute-path>` | An absolute `path` chooses the local workspace. Alternatively, `originUrl=<git-remote-url>` matches an existing workspace by Git remote; `path` takes precedence. | Sets initial composer text and does not send it. No public maximum URL length was found in the referenced documentation; any Preflight URL cap is an application limit, not a claimed Codex limit. |
| Cursor | `cursor://anysphere.cursor-deeplink/prompt?text=<context>` | The public prompt-link contract does not specify an exact working directory parameter. Include repository, branch and any known cwd in the context, and tell the user to verify the active workspace. | Prefills chat and requires user confirmation before execution. The documented maximum is 10,000 characters for the entire URL after encoding. |

Sources: [Claude Desktop link reference](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link), [Codex desktop link reference](https://learn.chatgpt.com/docs/reference/commands#deep-links), [Cursor deeplink reference](https://cursor.com/docs/reference/deeplinks).

## Hosted reviews and fallback behavior

A hosted Preflight page can use the same native links. It must not invent a local cwd from a repository name. Codex can use the repository's canonical Git remote URL as `originUrl`; Claude should omit `folder` and let the user choose; Cursor requires the user to verify the workspace.

Always retain an editable context preview and a separate **Copy context** action. When a length limit is exceeded, show a visible explanation and keep the complete text available to copy; never silently truncate feedback. If the app cannot open, use an honestly labelled **Open tool website** fallback plus copied context. Do not label an ordinary website link as a prefilled coding session.

Cursor additionally documents `https://cursor.com/link/prompt?text=<context>` as a web relay that lets the user open or copy the native link. It carries the context in a website URL. Native links remain the direct desktop handoff. No equivalent hosted coding-composer prefill URL for Claude or Codex was established in this research; do not infer one from their desktop parameters.

## Context boundary

The handoff preview should identify the review and repository, branch, known local cwd, exact selected snapshot ID and hash, scope, HEAD/base identifiers, and a link back to that review. Include only submitted feedback and explicit human-selected external feedback; exclude draft comments, authentication tokens, provider credentials, and private session state. Preserve external-feedback attribution and its untrusted-source label. For a historical snapshot, say so explicitly and ask the receiving tool to verify the current branch/HEAD before acting.

Opening does not acknowledge feedback delivery or mark work complete. Any acknowledgment remains an explicit action after the receiving tool reads and considers the submitted feedback.

## Installed evidence and verification limits

Read-only inspection found all three registered URL schemes in their macOS `Info.plist` files:

- Claude 5.11492.5, bundle `com.anthropic.claudefordesktop`, scheme `claude`.
- Codex 26.623.61825, bundle `com.openai.codex`, scheme `codex`.
- Cursor 3.22.9, bundle `com.todesktop.230313mzl4w4u92`, scheme `cursor`.

The installed Codex archive's `.vite/build/workspace-root-drop-handler-DeLi4ACJ.js` parses `prompt`, `path`, and `originUrl`; `.vite/build/main-CE4LBHPy.js` handles `newThread` by navigating with `prefillPrompt` and `prefillCwd`. Cursor's `extensions/cursor-deeplink/dist/main.js` handles `/prompt` through `deeplink.prompt.prefill`. Its internal workspace-name routing can fall back to the current window; this is not an exact-path guarantee. Claude's archive contains the `claude://code/new` route and `q` handling, consistent with its official reference.

Installed CLI help also confirms `codex app [PATH]` can open a workspace, `claude --desktop` can open the desktop surface, and `cursor --chat` can open a standalone chat window. These are app-opening fallbacks, not evidence that a positional CLI prompt is safe to prefill without execution. Do not invoke agent/exec/print commands for this handoff.

This evidence is official documentation plus static installed-app/CLI inspection. No model was launched, no link was opened in a native app, and no host configuration was modified. Native end-to-end behavior must be verified separately through the supported computer-use workflow.
