# Local API quick reference

Start the daemon with `preflight serve`, or run `preflight open`. The default API is `http://127.0.0.1:4848/api/v1`. Set `PREFLIGHT_PORT` when using a different port.

For scripts, read `agentToken` from `${PREFLIGHT_HOME:-$HOME/.preflight}/credentials.json` into a private environment variable named `PREFLIGHT_TOKEN`. Do not use the browser bootstrap or session token. Bearer requests are attributed to an agent; they cannot read private human drafts or change agent permissions.

```sh
curl --fail-with-body \
  -H "Authorization: Bearer $PREFLIGHT_TOKEN" \
  http://127.0.0.1:4848/api/v1/reviews
```

Use a returned review ID in the paths below. Mutations require `Content-Type: application/json`, including operations whose body is `{}`. Optional headers `X-Preflight-Agent` and `X-Preflight-Session` label agent actions and identify the current session.

| Method | Path after `/api/v1` | JSON body / result |
| --- | --- | --- |
| GET | `/reviews` | Registered reviews |
| GET | `/reviews/:id` | Review with visible history |
| POST | `/connections/bitbucket/review` | Import or reopen a PR by `url`. Supply both `sourceCommit` and `destinationCommit` to require the pair from a preview. Returns the saved review and snapshot. |
| GET | `/reviews/:id/snapshot` | Saved diff and canonical line anchors |
| GET | `/reviews/:id/feedback` | Submitted feedback; does not acknowledge delivery |
| GET | `/reviews/:id/export` | Markdown export |
| GET | `/reviews/:id/check` | Exact current snapshot approval status |
| POST | `/reviews/:id/capture` | Capture the current local diff or refresh an imported review from Bitbucket. Returns the latest snapshot. |
| PUT | `/reviews/:id/summary` | `{"body":"Review overview"}` |
| POST | `/reviews/:id/notes` | `{"body":"Walkthrough note"}` |
| POST | `/threads/:id/replies` | `{"body":"Explanation of the fix","parentReplyId":"optional-reply-id"}`; parent must belong to the same thread |
| POST | `/threads/:id/reactions` | `{"emoji":"👍","active":true,"replyId":"optional-reply-id"}`; desired state for the authenticated actor |
| POST | `/reviews/:id/comments` | Draft with `snapshotId`, `body`, and `subject`: `line` requires `fileKey`, `side`, `line`; `file` requires `fileKey`; `review` has no file or line anchor |
| POST | `/reviews/:id/ack` | `{"submissionIds":["submission-id"]}`; explicit feedback acknowledgement attributed to the agent/session headers |
| POST | `/reviews/:id/request-review` | `{}`; capture and request review, queue upload if enabled |
| GET | `/events` | Server-sent events; `after` query or `Last-Event-ID` resumes a cursor |

Example reply:

```sh
curl --fail-with-body -X POST \
  -H "Authorization: Bearer $PREFLIGHT_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'X-Preflight-Agent: Codex' \
  -H 'X-Preflight-Session: example-session' \
  --data '{"body":"Updated the validation and checked the affected flow."}' \
  http://127.0.0.1:4848/api/v1/threads/THREAD_ID/replies
```

For automatic integrations, the bundled MCP tools provide typed inputs and explicit feedback acknowledgment. Hosted mutations additionally require operation IDs and revision checks; use the hosted UI or paired MCP transport rather than treating this local quick reference as a hosted API contract.
