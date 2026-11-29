# Agent integrations

For ChatGPT Desktop or Claude Desktop, use the [desktop installation guide](../docs/installation.md).

The Claude and Codex packages are separate. Both use the same authenticated local MCP server. Put `preflight` on PATH before enabling either package. `preflight install claude` and `preflight install codex` generate reviewable configuration artifacts under `.preflight-install/`; they never modify existing user settings. Installation into a host is an explicit user action.

Claude includes its own hook schema. Codex uses MCP and a skill; hook support must be configured according to the installed host version. Browser sessions are human-authenticated; CLI/MCP calls always use the agent token. The token file is user-only. Human draft comments are excluded from agent reads. Owner policy defaults deny agent approval and resolution.

For a Bitbucket Cloud PR, connect the account once in the local desk and give its PR URL to Claude or Codex. The `import_bitbucket_pr` tool saves the provider diff and returns a review ID and immutable snapshot ID. `get_snapshot` pages through the file list and individual patches without a checkout. Agents can save a summary, draft and submit private findings, and reply to submitted discussion.

MCP Apps hosts can show the saved PR with a **Review this** button. Pressing it requests a walkthrough in the current chat. A host that rejects chat messages displays the request for manual copying. Tools-only clients can use the IDs directly. To import from the terminal, run `preflight import-pr <bitbucket-pr-url>`.
