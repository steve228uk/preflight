# Verification record

## Native Changes scrolling · 18 November 2026

- A later physical trackpad test in the six-file insurance-documents review found a second WebKit jump in Unified view with all files expanded. In file 2 the pane snapped from 11,000 to 7,065 CSS pixels after downward input. The file index and total height stayed constant, and the recorder detected no script scroll write. Disabling inline-size containment on the code columns eliminated both large reversals in the repeat pass. The desktop renderer uses Pierre’s basic line-count separators to avoid that containment. The A/B trace is in `test-results/scroll-anchoring/insurance-expanded-files.csv`.
- After Command-Q released port 4848, the reopened ad-hoc-signed app served the rebuilt renderer. We switched from the 201-file legal review to file 2 of the insurance-documents review in Unified view with all six files expanded. The user repeated the downward trackpad swipes and reported smooth scrolling. Both focused browser tests passed against the packaged helper, covering the Inbox bottom edge and diff scrolling in the desktop layout.
- In the open macOS Inbox, wheel input four CSS pixels above the bottom moved the overflowing review list. In a signed diagnostic window on the same daemon, the window, workspace and list all ended at 840 CSS pixels, and the list received the wheel event.
- Upward wheel input in the 201-file review moved the diff from 31,176 to 54,234 CSS pixels and advanced the visible file from 6 to 7. A physical trackpad swipe also reproduced the jump. In the 10-file review, the reversal occurred with every file mounted and the scroll height steady at 16,087 CSS pixels.
- With scroll anchoring disabled on the diff pane, four 1,680-pixel downward inputs and four upward inputs returned to zero in both reviews. After Command-Q and reopening the signed app, the same workspace served the rebuilt assets. The onboarding indicator retraced its file sequence, the large review crossed from file 7 to 6 on upward input, and the user confirmed smooth physical trackpad scrolling. Both focused compiled-browser regressions passed.

## Live review updates · 18 November 2026

- A new review appeared in an open Chrome inbox when a separate compiled MCP client created it. The open review then reflected the agent's summary, submitted comment, replies and reaction. Another reply appeared after the fixture checkout switched branches. The old build blocked that update when the Git check failed.
- Chrome and the packaged macOS WebKit app detected external edits to a working-tree review without a manual snapshot check or page reload. Both kept the active file and the file-list and diff scroll positions.
- A project added in a second browser tab appeared on the open Projects screen. A saved PR refreshed in one tab appeared in the other. The Bitbucket fixture still requires **Refresh from Bitbucket** to fetch upstream changes.
- The hosted browser test used disposable PostgreSQL. A paired agent's reply and a producer's summary upload appeared without reloading. The test reused the same snapshot for the summary upload to exercise event delivery independently of snapshot polling. The upload stayed stale in the old build.

## Review scrolling, Projects and MCP setup · 18 November 2026

- The old build reset the **Files changed** list to the top when a fresh working-tree snapshot arrived. The updated Chrome and packaged WebKit fixtures keep the selected file and both panel offsets when the active diff itself changes. WebKit verification waited for the replacement diff to finish laying out. The outer desktop frame stays fixed.
- Browser fixtures exercised the inbox back-navigation position, cross-project sidebar scrolling, pin and sort persistence, the collapsed review queue, Git folder registration and compact-rail emoji tooltips. The Projects fixture compares its content width, list width and padding with the Inbox. Local HTTP tests verified canonical linked-worktree registration and owner-only access.
- Codex and Claude Code accepted the setup commands in disposable profiles. The simulated MCP Apps host exercised full-screen controls, submitted comments and nested replies, a ChatGPT composer draft and a copy fallback. Live host rendering and personal harness installation remain unverified.

## Codex streaming and Bitbucket token-only sign-in · 18 November 2026

- A live ChatGPT plan request returned a valid SSE body with no Content-Type header. The corrected adapter read the events and passed a live synthetic connection probe with the user's existing grant in a disposable profile. The model called the test tool and completed the follow-up response.
- Bitbucket token-only and email-and-token sign-in passed against a mocked provider, including account scope errors, credential persistence and opening a pull request. The user's rejected Bitbucket token had not been saved, so live Bitbucket authentication remains unverified.

## Visible macOS materials and form controls · 18 November 2026

- The installed WebKit did not match either value of the reduced-transparency media query. This left the page, toolbar and sidebar opaque. Preflight now reads Reduce Transparency from AppKit and uses it to select the solid fallback. The native smoke test checks the computed alpha for both page states.
- Controlled red and blue backdrops changed the rendered toolbar and sidebar pixels through AppKit. The opaque workspace sample was identical on both captures.
- A rendered AppKit default button and text field served as a visual reference for the New review dialog. The packaged WebKit check verified flat input and select fills and at least 4.5:1 contrast for the white button text at the lightest point in the gradient. Five Rust tests and all 11 Chrome workflows passed.

## Agent onboarding and macOS materials · 18 November 2026

- The updated app's authenticated model picker returned 11 models for the existing ChatGPT connection. The installed Codex App Server request was rejected for an unsupported subscription input. A documented direct Responses request reached inference and returned the account's plan-sharing usage limit. No further live inference was attempted. A mocked Responses stream verified model selection, review tool round trip, final text and the actionable usage-limit message.
- All 11 Chrome workflows passed. The agent workflow exercised the Subscription and API controls, keyboard provider selection, the OpenAI-compatible model catalog and narrow Settings. All 115 runnable package tests passed, with 33 hosted PostgreSQL cases skipped in this run.
- The packaged app passed WebKit checks for the system accent, AppKit material indicator, compact rail and navigation. The isolated Claude PTY and LaunchServices checks, strict app signature verification and DMG checksum passed. Transparency uses Tauri's macOS private WebKit API flag.

## macOS window toolbar · 18 November 2026

- The packaged WebKit app passed toolbar placement, sidebar collapse and reopen, and Back and Forward through Settings. The LaunchServices check captured the macOS window controls and verified cold startup, single-window reopen and normal Quit against an isolated workspace.
- Chrome verified same-URL project history, reload, keyboard navigation, clearing forward history after a new selection, and narrow-window sidebar focus restoration. The focused workspace history test and all 11 compiled-app Chrome workflows passed.

## macOS app and in-app agents · 18 November 2026

- The Apple Silicon app, helper, ZIP and DMG built successfully. Strict nested signature verification and the disk image checksum passed. LaunchServices cold startup opened the authenticated workspace, and reopening reused one window. The isolated daemon remained available after normal Quit.
- The native smoke test passed with actual WebKit and an authenticated HttpOnly session. A fake Claude executable verified bidirectional PTY input and output and the bundled plugin path. Four Rust tests and Claude marketplace validation passed.
- All 142 package tests passed with 1,108 assertions against disposable PostgreSQL. The agent coverage includes private draft exclusion, summary attribution, handoff reactions, isolated validation before patch apply, unchanged staging and stale patch rejection.
- All 11 Chrome workflows passed on the final full run. The large-diff hover case timed out in the first run and passed in isolation and on the full rerun. The in-app agent flow used local SQLite and a loopback model fixture.
- The installed Codex and Claude executables each completed two tool-calling turns and resumed the same session through loopback model fixtures. OAuth tests used synthetic signed identity and token rotation. Live account consent, paid inference, signed-in Claude Desktop activity, Developer ID signing and notarization remain unverified.

Implementation date: 17 November 2026. Work was split across Astra agents; integration, independent code review, packaging checks and browser validation were performed by the parent orchestrator.

## Desktop release candidate 0.2.0 · 18 November 2026

- Built the Apple Silicon CLI installer, ChatGPT local marketplace archive, portable plugin ZIP and Claude Desktop MCPB from the same native executable. The macOS ad-hoc signature, archive integrity and all four release checksums passed.
- Installed the extracted CLI and ChatGPT plugin with the real Codex CLI in an empty temporary profile. Started the installed stdio server, read the settings card, changed the review focus and stopped the isolated daemon. Repeated installations and paths containing spaces were exercised.
- Validated the Claude manifest with Anthropic’s MCPB tooling and checked native entry point permissions and configuration resolution. The installed product uses one local workspace by default.
- Both TypeScript checks passed. All 129 package tests passed with disposable PostgreSQL. All nine Chrome workflows passed, including a Bitbucket PR round trip against a fixture and a settings card running in a simulated MCP Apps host.
- Signed-in ChatGPT and Claude Desktop GUI installs, a live ChatGPT web tunnel, notarization and marketplace publication remain unverified. Only the macOS Apple Silicon artifacts were built in this run.

## Offset identity, inbox and navigation

The rebuilt standalone binary passed all five compiled-app Chrome workflows. The expanded workspace fixture passed 27 desktop and mobile checks. A separate browser pass on a running local daemon verified keyboard collapse of an inbox group, seven rendered SVG glyphs, distinct highlighted code colours in both themes and zero horizontal page overflow at 390 px.

Targeted tests exercised the personal review-request feed with mocked GitHub and Bitbucket responses. The folder-picker endpoint was tested with an injected native chooser, and the macOS chooser script compiled. Live forge login and an actual native folder selection remain unverified.

## UI, discussion and agent-handoff expansion

The subsequent refinement adds repository navigation, collapsible panels, generated identity assets, private file/review discussion, nested replies, reactions, explicit agent/session acknowledgements, desktop handoff, and hosted PR status/public discussion.

- Integrated package suite: **106 tests, 550 assertions, no failures or skips**, including real isolated PostgreSQL, acknowledgement/reaction sync, provider retry recovery, HTTP/MCP discussion schemas, and conservative gate reporting.
- Root and web TypeScript checks passed. The macOS binary was rebuilt with embedded raster-safe assets and its signature verified by the build.
- Three compiled-app browser flows passed: the existing inline/resolve and large-review cases, plus file/review drafts, agent draft privacy, nested replies, reaction persistence, and explicit agent/session acknowledgement. The latter initially hit an ambiguous test locator because the receipt appears in both overview and footer; the corrected scoped test passed.
- Actual hosted browser + PostgreSQL flow passed, including generated PNG loading, offline saved diff, private draft, atomic submission, and persisted reply. Identity and forge calls were mocked.
- Independent expanded Chrome checks cover desktop/mobile in both themes, native-link context without launching apps, copy success/failure, explicit public previews/posts against mocks, and panel keyboard behavior. Results are retained in `test-results/review-workspace/results.json`.
- The expanded workspace passed **27 checks**. A further **18 focused checks** verified the compact reaction picker, root/nested reaction removal, keyboard/outside dismissal, mobile bounds, and modal buttons above active notifications. A reproduced delayed-scroll dismissal bug was fixed before those checks passed.
- Independent code review identified and corrected misleading working-snapshot matches and same-name CI integration matching. Unknown effective requirements remain unknown rather than claiming merge readiness.
- Final public-comment hardening binds the preview token to the owner, review, exact PR, body, reply target, operation ID and expiry. Targeted HTTP regressions reject changed bindings before provider writes and retain idempotent replay; the UI carries the same token and clears stale previews.
- Final acceptance after those fixes: **11 provider/HTTP tests / 77 assertions**, **3 public-preview browser checks**, and the scoped compiled-app feedback flow passed. The dark-theme identifier sample measured **9.98:1** contrast after syntax highlighting settled; no persistent palette issue reproduced.

Native app schemes were checked against documentation and installed handlers, but no native draft was opened or sent. Live OAuth/provider writes, host plugin installation, and deployment remain unverified. GitHub conversation reactions need Issues write permission; inline reactions need Pull requests write permission. Bitbucket comment reactions are unavailable through its supported API. See [handoff evidence](handoff-integrations.md) and [UI design evidence](ui-refinement.md).

## Earlier foundation verification

- Bun dependency installation with a frozen lockfile.
- TypeScript checking for the core, servers, CLI, and React application.
- Automated core, browser-data-source, HTTP, daemon, hook, PostgreSQL, authentication, forge-adapter and synchronization tests: 73 passed, 315 assertions, no skips or failures in the final integrated run.
- Final inspection then found and fixed implicit CLI review lookup after a branch switch. The additional regression passed (5 assertions), and related hook tests passed again (12 assertions). Lookup now resolves the current worktree and branch from subdirectories; explicit review IDs remain supported. The binary was rebuilt and browser checks repeated afterward.
- PostgreSQL tests used an isolated Homebrew PostgreSQL 18 instance on loopback port 55484, not any existing application database.
- Local → hosted snapshot → hosted reviewer feedback → local agent reply → hosted history round trip, preserving attribution and explicit delivery acknowledgment.
- Official MCP SDK client initialization, tool listing/calls, and paired-token revocation against the remote HTTP transport.
- Compiled macOS arm64 executable with embedded web assets. The build signs and verifies it because the initial Bun output had an invalid ad-hoc signature.
- Two Playwright tests passed against the compiled executable: inline gutter comment, private draft, request changes, reply and resolve, plus the large fixture below. Both themes inspected, including computed dark color scheme within the diff shadow root.
- Large browser fixture: 40 changed files, approximately 5,200 added/deleted lines, 30 annotations, split/unified switching, file navigation and 390px mobile layout.
- Actual hosted browser/server/PostgreSQL flow: signed session, stored snapshot, draft privacy, atomic feedback submission and persisted reply without a local producer running. Only the identity/forge provider responses were mocked.
- Hosted UI fixture: cached inbox groups, comment/submit/thread keyboard shortcuts, explicitly selected external feedback import, preview before PR write, selected submitted history, and a read-only publication page. The fixture waits for the diff before invoking shortcuts; its initial heading-only readiness check was corrected after an independent run timed out.
- Docker Compose configuration parses successfully.
- `claude plugin validate plugins/claude` passes with an optional missing catalog icon warning.

Screenshots are retained under `test-results/` and `packages/web/test-results/` (ignored by Git).

## Limits

- Live GitHub/Bitbucket OAuth, account permissions and PR writes require configured provider applications and were not exercised against real accounts. Tests use mocked provider responses; no live PRs were created.
- Claude and Codex plugins were not installed into personal host settings. Hook handlers and MCP transports were tested, but full interactive host acceptance remains to be performed after explicit installation.
- Linux binaries and the Docker image were not executed here. Docker.app is an incomplete installation with a missing executable, and no Docker daemon is available. Compose syntax validation is not container runtime validation.
- No public deployment, domain registration, package publication, commit or push was performed.
- Initial macOS process-start measurements were 120.3ms for the first sample and 55.3ms median for subsequent launches of `--version`; these are process-launch measurements, not a guarantee of under-100ms cold hook execution.
- Diff capture fails explicitly above 500 files, 16MiB of combined diff, or 2MiB per untracked file. Unsupported working submodules and untracked nonregular files fail visibly instead of being silently omitted.
- Shiki language/theme chunks produce bundle-size advisories. They are loaded separately by the browser; the compiled binary embeds them for offline local operation.

## Implementation choices

The web UI currently uses custom React components and CSS rather than the planned shadcn/Tailwind/TanStack stack. The transport interface is retained. Server-generated canonical line indexes validate anchors; Pierre parses isolated patches for rendering. Rendering/anchor parity is covered by fixtures rather than sharing a single parser implementation. These are explicit deviations from the original dependency and parser design, not claims that those libraries were adopted.

Tauri, stack visualization, GitLab, native Windows and live channels remain planned. The desktop release above adds local MCP Apps review and settings cards.

## Reproduce

```sh
bun install --frozen-lockfile
bun run typecheck
PREFLIGHT_TEST_DATABASE_URL=postgres://USER@127.0.0.1:PORT/TEST_DATABASE bun run test
bun run build
bun run test:e2e
PREFLIGHT_TEST_DATABASE_URL=postgres://USER@127.0.0.1:PORT/TEST_DATABASE bun run test:hosted-browser
bun tests/review-workspace.mts
bun tests/review-workspace.mts --refinements
bun tests/review-workspace.mts --public-preview
```

Use a dedicated test database. Without `PREFLIGHT_TEST_DATABASE_URL`, PostgreSQL-dependent unit tests are explicitly skipped. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` when Chrome is installed at a different path.

The workspace fixture reads the built `packages/web/dist` and mocks API/provider
responses. The focused modes cover the reaction/modal refinements and public
preview-token flow respectively. Use `--output=test-results/compiled` for
Playwright runs when preserving other browser evidence: its default output
directory cleanup can otherwise remove screenshots from a previous fixture.

### Local Bitbucket and review preferences

The local build and typechecks passed. The package run passed 93 tests and skipped 33 with no PostgreSQL test URL configured. The seven compiled browser tests include connecting and disconnecting a simulated Bitbucket account, opening a requested or pasted PR, recovering from a changed PR and filtering files with optional viewed tracking. The local server tests independently exercise token storage, caller permissions and the provider's diff redirect using a simulated Bitbucket API. Live Bitbucket credentials were not used.

The review-workspace browser fixture passed 27 checks. A separate desktop and narrow-screen check against the running binary exercised the saved agent summary, edit/cancel, summary handoff and local token form.

### Checkout-free Bitbucket reviews · 18 November 2026

The integrated build and both TypeScript checks passed. The package run passed 97 tests with 751 assertions and skipped 33 database-dependent tests. All eight browser tests passed. The PR workflow used a real local daemon and SQLite with simulated Bitbucket responses. It exercised stale-preview rejection, review reuse, Claude/Codex handoff context, summary provenance across refresh and history, and offline access after disconnecting.

An SDK client exercised the local stdio MCP import, paged snapshot reads, private summary, anchored comment, submission and thread reply. A browser host fixture checked the MCP Apps button and its selectable-prompt fallback. A separate smoke test verified the compiled executable advertised the tools, embedded the widget and read a saved demo review. Live Bitbucket access and a completed model turn inside an installed Claude or Codex client remain unverified.
