import { chromium, expect } from "@playwright/test";
import { resolve, join } from "node:path";
import { mkdirSync } from "node:fs";
const root = resolve(import.meta.dir, "../dist");
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const file = Bun.file(join(root, path === "/" ? "index.html" : path));
    return new Response(
      (await file.exists()) ? file : Bun.file(join(root, "index.html")),
    );
  },
});
const base = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({
  timeout: 20_000,
  executablePath:
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10_000);
page.setDefaultNavigationTimeout(20_000);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
const snapshot = {
  id: "snapshot-1",
  reviewId: "review",
  hash: "f".repeat(40),
  scope: "committed",
  head: "a".repeat(40),
  base: "b".repeat(40),
  createdAt: "2026-11-17T10:00:00Z",
  files: [
    {
      key: "file",
      path: "hello.ts",
      status: "M",
      oldPath: null,
      binary: false,
      diff: 'diff --git a/hello.ts b/hello.ts\nindex 123..456 100644\n--- a/hello.ts\n+++ b/hello.ts\n@@ -1 +1 @@\n-export const hello = "before";\n+export const hello = "after";\n',
      lines: [
        {
          side: "old",
          line: 1,
          text: 'export const hello = "before";',
          type: "delete",
        },
        {
          side: "new",
          line: 1,
          text: 'export const hello = "after";',
          type: "add",
        },
      ],
    },
  ],
};
const review: any = {
  id: "review",
  repoPath: "team/preflight",
  repository: { provider: "github", id: "1", fullName: "team/preflight" },
  branch: "feature/hello",
  baseRef: "main",
  scope: "committed",
  title: "A clearer greeting",
  status: "open",
  revision: 1,
  latestSnapshotId: snapshot.id,
  summary: "Explain the greeting.",
  createdAt: "2026-11-17T10:00:00Z",
  updatedAt: "2026-11-17T10:00:00Z",
  snapshot,
  threads: [],
  notes: [],
  submissions: [],
};
let applied = false;
let imported: string[] = [];
const policy = {
  agentReply: true,
  agentResolve: false,
  agentPublish: false,
  agentApprove: false,
};
await page.route("**/api/v1/**", async (route) => {
  const url = new URL(route.request().url()),
    path = url.pathname;
  let result: any;
  if (path.endsWith("/context"))
    result = {
      mode: "hosted",
      authenticated: true,
      user: { id: "owner", name: "Reviewer" },
    };
  else if (path.endsWith("/events"))
    return route.fulfill({
      contentType: "text/event-stream",
      body: ": heartbeat\n\n",
    });
  else if (path.endsWith("/reviews")) result = [review];
  else if (path.endsWith("/check"))
    result = {
      reviewId: "review",
      snapshotId: snapshot.id,
      ok: false,
      status: review.submissions.length ? "request_changes" : "pending",
      reason: "Saved snapshot",
    };
  else if (path.endsWith("/snapshots")) result = [snapshot];
  else if (path.endsWith("/policy")) result = policy;
  else if (path.endsWith("/publications")) result = [];
  else if (path.endsWith("/forge-feedback"))
    result = {
      binding: {
        repository: review.repository,
        pullRequestId: 1,
        url: "https://github.com/team/preflight/pull/1",
      },
      comments: [
        {
          id: "forge-1",
          body: "External feedback <script>window.__injected=true</script>",
          author: "External reviewer",
          url: "https://github.com/team/preflight/pull/1#comment",
          createdAt: review.createdAt,
          source: "github",
        },
      ],
      readOnly: true,
    };
  else if (path.endsWith("/forge-feedback/import")) {
    const body = route.request().postDataJSON();
    imported = body.commentIds;
    review.notes = [
      {
        id: "note-imported",
        body: "Imported external feedback",
        createdAt: review.createdAt,
      },
    ];
    review.revision++;
    result = { revision: review.revision };
  } else if (path === "/api/v1/repositories") result = [review.repository];
  else if (path.endsWith("/submit")) {
    const body = route.request().postDataJSON();
    review.threads = body.comments.map((comment: any) => ({
      ...comment,
      id: "thread-1",
      snapshotId: snapshot.id,
      reviewId: "review",
      authorName: "Reviewer",
      authorKind: "human",
      createdAt: review.createdAt,
      state: "submitted",
      resolved: false,
      replies: [],
    }));
    review.submissions = [
      {
        id: "submission-1",
        snapshotId: snapshot.id,
        verdict: body.verdict,
        createdAt: review.createdAt,
      },
    ];
    review.inboxState = "waiting_on_agent";
    review.openThreadCount = review.threads.length;
    review.revision++;
    result = { revision: review.revision };
  } else if (path.endsWith("/publish/preview")) {
    const body = route.request().postDataJSON();
    result = {
      previewToken: "fixture-preview",
      plan: {
        repository: review.repository,
        sourceRepository: review.repository,
        branch: review.branch,
        base: body.base,
        head: snapshot.head,
        title: body.title,
      },
      history: {
        snapshotId: snapshot.id,
        submissionIds: body.submissionIds,
        summary: body.summary,
      },
    };
  } else if (path.endsWith("/publish")) {
    applied = true;
    result = {
      publicationUrl: base + "/publications/publication-1",
      pullRequest: {
        created: true,
        url: "https://github.com/team/preflight/pull/1",
      },
    };
  } else if (path.endsWith("/publications/publication-1"))
    result = {
      id: "publication-1",
      reviewId: "review",
      repository: review.repository,
      snapshot,
      snapshots: [snapshot],
      submissions: review.submissions,
      threads: review.threads,
      summary: review.summary,
      createdAt: review.createdAt,
    };
  else if (path.endsWith("/reviews/review")) result = review;
  else
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected fixture request " + path },
    });
  return route.fulfill({ json: result });
});
try {
  await page.goto(base + "/?review=review");
  await expect(
    page.getByRole("heading", { name: "A clearer greeting" }),
  ).toBeVisible();
  await expect(page.locator("[data-line-number-content]").last()).toBeVisible();
  console.log("Hosted smoke: diff ready; checking keyboard actions");
  await page.keyboard.press("c");
  await page
    .getByRole("textbox", { name: "Inline comment", exact: true })
    .fill("Please document the new greeting.");
  await page.keyboard.press("Control+Enter");
  await expect(
    page.getByText("1 draft comment", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Review verdict").selectOption("request_changes");
  await page.getByRole("heading", { name: "A clearer greeting" }).click();
  await page.keyboard.press("Control+Enter");
  await expect(
    page.getByText("Changes requested", { exact: true }).first(),
  ).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.locator('[data-thread-id="thread-1"]')).toBeFocused();
  await page.keyboard.press("p");
  await expect(page.locator('[data-thread-id="thread-1"]')).toBeFocused();
  await page.goto(base + "/");
  await expect(
    page.getByRole("region", { name: "Waiting on agent", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /A clearer greeting/ }).click();
  await page.getByRole("button", { name: /Overview/ }).click();
  await expect(
    page.getByText(
      "External feedback <script>window.__injected=true</script>",
      { exact: true },
    ),
  ).toBeVisible();
  expect(await page.evaluate(() => " __injected".trim() in window)).toBe(false);
  expect(imported).toEqual([]);
  await page
    .getByRole("checkbox", { name: "Import comment from External reviewer" })
    .check();
  await page
    .getByRole("button", { name: "Import selected (1)", exact: true })
    .click();
  await expect(
    page.getByText("1 comment imported into review notes.", { exact: true }),
  ).toBeVisible();
  expect(imported).toEqual(["forge-1"]);
  await page
    .getByRole("button", { name: "Prepare pull request", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Preview publication", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Confirm publication" }),
  ).toBeVisible();
  expect(applied).toBe(false);
  await page
    .getByRole("button", { name: "Publish to GitHub", exact: true })
    .click();
  await expect(
    page.getByText("Pull request created.", { exact: true }),
  ).toBeVisible();
  expect(applied).toBe(true);
  await page.goto(base + "/publications/publication-1");
  await expect(
    page.getByRole("heading", { name: "team/preflight" }),
  ).toBeVisible();
  await expect(
    page.getByText("Please document the new greeting.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Submit review", exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  mkdirSync(resolve(import.meta.dir, "../test-results"), { recursive: true });
  await page.screenshot({
    path: resolve(import.meta.dir, "../test-results/hosted-publication.png"),
  });
  console.log(
    "Hosted fixture browser smoke passed: keyboard comment/submit/thread navigation, grouped inbox, explicit plain-text forge import, preview/apply, immutable history.",
  );
} finally {
  await browser.close();
  server.stop(true);
}
