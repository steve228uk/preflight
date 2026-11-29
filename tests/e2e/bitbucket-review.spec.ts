import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("save a Bitbucket PR, prepare agent handoffs and reopen the review offline", async ({ page }, info) => {
  const home = mkdtempSync(join(tmpdir(), "preflight-pr-browser-"));
  const daemon = spawn("bun", ["tests/e2e/bitbucket-server.fixture.ts", home], { stdio: "inherit" });
  const stopped = new Promise<void>(resolve => daemon.once("exit", () => resolve()));
  const errors: string[] = [];
  page.on("pageerror", err => errors.push(err.message));
  try {
    await expect.poll(() => existsSync(join(home, "port"))).toBe(true);
    const base = "http://127.0.0.1:" + readFileSync(join(home, "port"), "utf8");
    const { bootstrapToken } = JSON.parse(readFileSync(join(home, "credentials.json"), "utf8"));
    await page.goto(base + "/bootstrap#token=" + bootstrapToken);
    await page.waitForURL(base + "/reviews");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByLabel("Review focus").selectOption("testing");
    await expect(page.getByLabel("Review focus")).toHaveValue("testing");
    await page.getByRole("button", { name: "Connect Bitbucket" }).click();
    const tokenLink = page.getByRole("link", { name: /Open Atlassian API tokens/ });
    await expect(tokenLink).toHaveAttribute("href", "https://id.atlassian.com/manage-profile/security/api-tokens");
    await expect(tokenLink).toHaveAttribute("target", "_blank");
    await expect(page.getByRole("region", { name: "Bitbucket Cloud" }).locator("code")).toHaveText([
      "read:user:bitbucket", "read:workspace:bitbucket", "read:repository:bitbucket", "read:pullrequest:bitbucket",
    ]);
    await expect(page.getByLabel("Atlassian email", {exact: true})).toHaveCount(0);
    await page.getByLabel("API token").fill("fixture-read-only");
    await page.getByRole("button", { name: "Save connection" }).click();
    await page.getByRole("button", { name: "View pull requests" }).click();
    const feed = page.getByRole("region", { name: "Provider review requests" });
    await feed.getByRole("button", { name: /Improve navigation/ }).click();
    const preview = page.getByRole("dialog", { name: "Bitbucket pull request" });
    await expect(preview.getByLabel("Unified diff")).toContainText("+new");

    // The opened preview belongs to an exact pair of commits.
    writeFileSync(join(home, "updated"), "");
    await preview.getByRole("button", { name: "Review this" }).click();
    await expect(preview.getByRole("alert")).toBeVisible();
    await preview.getByRole("button", { name: "Refresh pull request" }).click();
    await expect(preview.getByLabel("Unified diff")).toContainText("+updated");
    await preview.getByRole("button", { name: "Review this" }).click();
    await expect(page).toHaveURL(/\/reviews\/rev_[^/]+\/overview$/);
    const saved = page.url();
    const composer = page.getByRole("dialog", { name: "Continue in your coding tool" });
    await page.getByRole("button", { name: "Open in another app" }).click();
    await expect(composer.getByLabel("Agent task")).toHaveValue("walkthrough");
    await expect(composer.getByLabel("Context", { exact: true })).toHaveValue(/get_snapshot/);
    const prompt = await composer.getByLabel("Context", { exact: true }).inputValue();
    expect(prompt).toContain("c".repeat(40));
    expect(prompt).toContain("b".repeat(40));
    expect(prompt).toContain("get_snapshot");
    expect(prompt).toContain("nextOffset");
    expect(prompt).not.toContain("get_review");
    expect(prompt).toContain("Prioritize changed behavior that lacks meaningful tests");
    expect(prompt).toContain("set_summary");
    expect(prompt).toContain("reply_to_thread");
    expect(prompt).not.toContain("workingDirectory");
    const codex = new URL((await composer.getByRole("link", { name: "Open in Codex" }).getAttribute("href"))!);
    expect(codex.searchParams.has("path")).toBe(false);
    await composer.getByLabel("Coding tool").selectOption("claude");
    const claude = new URL((await composer.getByRole("link", { name: "Open in Claude" }).getAttribute("href"))!);
    expect(claude.searchParams.get("q")).toBe(prompt);
    expect(claude.searchParams.has("folder")).toBe(false);
    await composer.getByRole("button", { name: "Close handoff" }).click();
    await page.getByRole("button", { name: "Close agent chat" }).click();
    await expect(page.getByRole("heading", { name: "Improve navigation" })).toBeVisible();
    await expect(page.locator(".status-pill")).toHaveText("Needs your review");
    await expect(page.getByRole("button", { name: "Refresh from Bitbucket" })).toBeVisible();
    await expect(page.getByLabel("Project", { exact: true })).toHaveValue("studio/desk");
    await expect(page.getByTitle("Change base and scope")).toHaveCount(0);
    await page.getByRole("button", { name: /^Overview/ }).click();
    await expect(page.getByRole("link", { name: "studio/desk #17" })).toBeVisible();
    await expect(page.getByText("Review sharing", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("bitbucket-overview.png") });
    await page.getByRole("navigation", { name: "Review workspace" }).getByRole("button", { name: "Inbox", exact: true }).click();
    await page.getByRole("group", { name: "Inbox filter" }).getByRole("button", { name: /Needs my review/ }).click();
    // A second click from a pasted URL reuses the same review and snapshot.
    await feed.getByRole("textbox", { name: "Bitbucket pull request URL" }).fill("https://bitbucket.org/studio/desk/pull-requests/17");
    await feed.getByRole("button", { name: "Open PR" }).click();
    await preview.getByRole("button", { name: "Review this" }).click();
    await expect(page).toHaveURL(saved);
    await page.getByRole("button", { name: "Open in another app" }).click();
    await composer.getByRole("button", { name: "Close handoff" }).click();
    await page.getByRole("button", { name: "Close agent chat" }).click();

    await page.getByRole("button", { name: /^Overview/ }).click();
    const history = page.getByLabel("Snapshot history");
    const firstSnapshot = await history.inputValue();
    const provenance = page.getByText("This summary describes a different snapshot.");
    await page.getByRole("button", { name: "Write summary" }).click();
    await page.getByRole("textbox", { name: "Review summary" }).fill("The toolbar has a new shortcut.");
    await page.getByRole("button", { name: "Save summary" }).click();
    await expect(page.getByText("The toolbar has a new shortcut.", { exact: true })).toBeVisible();
    await expect(provenance).toHaveCount(0);
    const observer = await page.context().newPage();
    try {
      await observer.goto(saved);
      const observerHistory = observer.getByLabel("Snapshot history");
      await expect(observerHistory).toHaveValue(firstSnapshot);
      const documentStart = await observer.evaluate(() => performance.timeOrigin);
      writeFileSync(join(home, "revised"), "");
      await page.getByRole("button", { name: "Refresh from Bitbucket" }).click();
      await expect(provenance).toBeVisible();
      await expect(observerHistory).toHaveValue(await history.inputValue());
      await expect(observer.getByText("This summary describes a different snapshot.")).toBeVisible();
      expect(await observer.evaluate(() => performance.timeOrigin)).toBe(documentStart);
    } finally {
      await observer.close();
    }
    const nextSnapshot = await history.inputValue();
    expect(nextSnapshot).not.toBe(firstSnapshot);
    const historicalRequest = (url: URL) => url.pathname === "/api/v1/snapshots/" + firstSnapshot;
    let releaseSnapshot!: () => void;
    const delaySnapshot = new Promise<void>(resolve => { releaseSnapshot = resolve; });
    await page.route(historicalRequest, async route => { await delaySnapshot; await route.continue(); });
    try {
      await history.selectOption(firstSnapshot);
      await expect(page.getByText("Loading snapshot…", {exact:true})).toBeVisible();
    } finally {
      releaseSnapshot();
    }
    await expect(page.getByRole("heading", {name:"Review summary", exact:true})).toBeVisible();
    await expect(provenance).toHaveCount(0);
    await history.selectOption(nextSnapshot);
    await page.getByRole("button", { name: "Edit summary" }).click();
    await page.getByRole("textbox", { name: "Review summary" }).fill("The updated shortcut handles focus.");
    await page.getByRole("button", { name: "Save summary" }).click();
    await expect(provenance).toHaveCount(0);
    await history.selectOption(firstSnapshot);
    await expect(provenance).toBeVisible();

    await page.goto(base + "/settings#connections");
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(page.getByRole("button", { name: "Connect Bitbucket" })).toBeVisible();
    await page.goto(base + "/reviews");
    const savedList = page.getByRole("main");
    await savedList.getByRole("button", { name: /Improve navigation/ }).click();
    await expect(page).toHaveURL(saved);
    await expect(page.getByRole("heading", { name: "Improve navigation" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ask agent" })).toBeVisible();
    await expect(composer).toHaveCount(0);
    await page.getByRole("button", { name: "Refresh from Bitbucket" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Improve navigation" })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    daemon.kill();
    await stopped;
    rmSync(home, { recursive: true, force: true });
  }
});
