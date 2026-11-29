import { expect, test } from "@playwright/test";
import { join, resolve } from "node:path";
import type { BranchGraph } from "../../packages/core/src/branch-relationships";
import type { Review } from "../../packages/web/src/types";

const origin = "http://127.0.0.1:49931";
const timestamp = "2026-01-02T12:00:00Z";

function stack(project: string, baseDigit: string, parentDigit: string, childDigit: string) {
  // Both projects have the same display name but separate repository identities.
  const repoPath = `/fixture/${project}/shared`;
  const parent = {
    id: `${project}-base`,
    latestSnapshotId: `${project}-base-snapshot`,
    repoPath,
    repoIdentity: `${repoPath}/.git`,
    title: `${project} prerequisite`,
    branch: `feature/${project}-base`,
    baseRef: "main",
    scope: "committed",
    status: "open",
    inboxState: "needs_review",
    summary: "",
    updatedAt: timestamp,
    createdAt: timestamp,
  } satisfies Review;
  const child: Review = {
    ...parent,
    id: `${project}-child`,
    latestSnapshotId: `${project}-child-snapshot`,
    title: `${project} follow-up`,
    branch: `feature/${project}-child`,
  };
  const graph: BranchGraph = {
    verified: true,
    branches: [
      { id: parent.id, branch: parent.branch, head: parentDigit.repeat(40), baseRef: "main", base: baseDigit.repeat(40) },
      { id: child.id, branch: child.branch, head: childDigit.repeat(40), baseRef: "main", base: baseDigit.repeat(40) },
    ],
    parents: { [parent.id]: [], [child.id]: [parent.id] },
  };
  return { parent, child, graph };
}

test("groups the review queue by project and toggles integrated branch relationships", async ({ page }, info) => {
  const assets = resolve("packages/web/dist");
  const left = stack("left", "a", "b", "c");
  const right = stack("right", "d", "e", "f");
  const reviews = [left.child, right.child, left.parent, right.parent];
  const graphs = { left: left.graph, right: right.graph };
  const requested = new Set<string>();
  await page.route(origin + "/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/" || pathname === "/reviews") {
      return route.fulfill({ path: join(assets, "index.html") });
    }
    if (pathname === "/api/v1/context") return route.fulfill({ json: { mode: "local", authenticated: true } });
    if (pathname === "/api/v1/reviews") return route.fulfill({ json: reviews });
    if (pathname === "/api/v1/projects") return route.fulfill({ json: [] });
    if (pathname === "/api/v1/connections/bitbucket") return route.fulfill({ json: { connected: false } });
    if (pathname === "/api/v1/events") return route.fulfill({ contentType: "text/event-stream", body: ": fixture\n\n" });
    const match = /^\/api\/v1\/reviews\/(left|right)-(base|child)\/branch-relationships$/.exec(pathname);
    if (match) {
      const project = match[1] as keyof typeof graphs;
      requested.add(project);
      return route.fulfill({ json: graphs[project] });
    }
    if (pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: { error: "Unknown fixture request" } });
    return route.fulfill({ path: join(assets, pathname) });
  });

  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(origin + "/reviews");
  const queue = page.locator(".inbox-group-needs_review");
  const headings = queue.getByRole("heading", { level: 3, name: /shared/ });
  const grouped = page.getByRole("button", { name: "Group by project", exact: true });
  const relationships = page.getByRole("button", { name: "Show branch relationships", exact: true });
  const rows = queue.locator(".review-row");
  const leftChild = rows.filter({ hasText: left.child.title });
  const rightChild = rows.filter({ hasText: right.child.title });
  const leftDependency = leftChild.locator(".inbox-review-relationship");
  const search = page.getByRole("textbox", { name: "Find a review" });

  await expect(grouped).toHaveAttribute("aria-pressed", "true");
  await expect(relationships).toHaveAttribute("aria-pressed", "false");
  await expect(headings).toHaveCount(2);
  await expect(queue.locator(".inbox-project-path")).toHaveText([left.parent.repoPath, right.parent.repoPath]);
  for (const review of reviews) {
    await expect(rows.filter({ hasText: review.title })).toHaveCount(1);
  }
  expect(requested.size).toBe(0);

  await relationships.focus();
  await relationships.press("Space");
  await expect(relationships).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => [...requested].sort()).toEqual(["left", "right"]);
  await expect(rows).toHaveCount(4);
  await expect(leftDependency).toContainText(left.parent.branch);
  await expect(rightChild.locator(".inbox-review-relationship")).toContainText(right.parent.branch);
  await expect(leftChild.locator(".review-relationship-lines")).toBeVisible();
  await expect(rightChild.locator(".review-relationship-lines")).toBeVisible();
  await page.screenshot({ path: info.outputPath("inbox-relationships-desktop.png"), animations: "disabled" });

  const desktop = page.viewportSize()!;
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(rows.first()).toHaveCSS("transition-duration", "0s");
  await expect(page.getByRole("group", { name: "Inbox filter" }).getByRole("button", { pressed: true }))
    .toHaveCSS("transition-duration", "0s");
  await expect(leftChild.locator(".review-relationship-lines")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("inbox-relationships-narrow.png") });
  await page.setViewportSize(desktop);

  await search.fill("left follow-up");
  await expect(rows).toHaveCount(1);
  await expect(leftDependency).toContainText(left.parent.branch);
  await expect(leftChild.locator(".review-relationship-lines")).toHaveCount(0);
  await search.clear();

  await grouped.click();
  await expect(headings).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  await expect(rows.locator(".review-row-content > strong")).toHaveText(reviews.map(review => review.title));
  await expect(queue.locator(".review-relationship-lines")).toHaveCount(0);
  await expect(leftDependency).toContainText(left.parent.branch);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(grouped).toHaveAttribute("aria-pressed", "false");
  await expect(relationships).toHaveAttribute("aria-pressed", "true");
  await expect(leftDependency).toContainText(left.parent.branch);

  await relationships.click();
  await expect(leftDependency).toHaveCount(0);
  await expect(queue.locator(".review-relationship-lines")).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  await grouped.click();
  await expect(headings).toHaveCount(2);
});
