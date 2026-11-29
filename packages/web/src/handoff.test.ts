import { describe, expect, test } from "bun:test";
import { handoffContext, handoffLink, type HandoffReview } from "./handoff";

const review = {
  id: "review-1", title: "Keep review context", repoPath: "/Users/test/My project", branch: "feature/review", baseRef: "main", scope: "working", summary: "Preserve context when switching files.",
  snapshot: { id: "snapshot-1", hash: "exact-diff-hash", head: "head-sha", base: "base-sha", scope: "working", files: [{ key: "file-1", path: "src/review.ts" }] },
  submissions: [{ id: "submission-1", snapshotId: "snapshot-1", verdict: "request_changes", authorName: "Reviewer", createdAt: "2026-11-17T15:00:00Z" }],
  threads: [
    { id: "submitted", snapshotId: "snapshot-1", fileKey: "file-1", side: "new", line: 3, body: "Keep this feedback", authorName: "Reviewer", state: "submitted", resolved: false, replies: [{ id: "reply-1", body: "I can reproduce it", authorName: "Agent" }] },
    { id: "draft", snapshotId: "snapshot-1", fileKey: "file-1", side: "new", line: 4, body: "PRIVATE DRAFT", authorName: "Reviewer", state: "draft", resolved: false, replies: [] },
    { id: "resolved", snapshotId: "snapshot-1", fileKey: "file-1", side: "new", line: 5, body: "RESOLVED HISTORY", authorName: "Reviewer", state: "submitted", resolved: true, replies: [] },
  ],
} as unknown as HandoffReview;

describe("agent handoff", () => {
  test("private review names exact snapshot and excludes drafts and bootstrap credentials", () => {
    const text = handoffContext(review, "local", "http://localhost:4848/bootstrap?token=SECRET#credential");
    expect(text).toContain("Use a fresh reviewer subagent without prior chat context");
    expect(text).toContain("Don’t change code or send or post anything on my behalf");
    expect(text).toContain("http://localhost:4848/reviews/review-1/overview");
    expect(text).toContain("exact-diff-hash");
    expect(text).toContain("Keep this feedback");
    expect(text).toContain('"verdict": "request_changes"');
    expect(text).toContain("src/review.ts");
    expect(text).not.toContain("PRIVATE DRAFT");
    expect(text).not.toContain("RESOLVED HISTORY");
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("credential");
  });
  test("review and chat intents remain read-only; address preserves explicit publication boundaries", () => {
    const linked: HandoffReview = { ...review, forgeBinding: { url: "https://github.com/team/repo/pull/12", pullRequestId: 12, repository: { provider: "github", fullName: "team/repo" } } };
    expect(handoffContext(linked, "hosted", "https://review.example", "review")).toStartWith("Please run a private review of https://github.com/team/repo/pull/12");
    expect(handoffContext(linked, "hosted", "https://review.example", "chat")).toContain("Don’t change code or send or post anything");
    expect(handoffContext(review, "local", "http://localhost:4848", "address")).toContain("Do not approve, resolve, publish, commit, or push unless I explicitly ask");
  });
  test("native links encode prompt text and local directory without execution parameters", () => {
    const prompt = "Discuss & verify #12?\nDo not send — ✓";
    const codex = new URL(handoffLink("codex", prompt, review, "local").href);
    expect(codex.protocol + "//" + codex.host + codex.pathname).toBe("codex://threads/new");
    expect(Object.fromEntries(codex.searchParams)).toEqual({ prompt, path: review.repoPath });
    const claude = new URL(handoffLink("claude", prompt, review, "local").href);
    expect(claude.protocol + "//" + claude.host + claude.pathname).toBe("claude://code/new");
    expect(Object.fromEntries(claude.searchParams)).toEqual({ q: prompt, folder: review.repoPath });
    const cursor = new URL(handoffLink("cursor", prompt, review, "local").href);
    expect(cursor.protocol + "//" + cursor.host + cursor.pathname).toBe("cursor://anysphere.cursor-deeplink/prompt");
    expect(Object.fromEntries(cursor.searchParams)).toEqual({ text: prompt });
  });
  test("hosted handoff never invents a local working directory", () => {
    const hosted = { ...review, repoPath: "team/repo" };
    for (const target of ["codex", "claude", "cursor"] as const) {
      const url = new URL(handoffLink(target, "Discuss this", hosted, "hosted").href);
      expect(url.searchParams.has("path")).toBe(false);
      expect(url.searchParams.has("folder")).toBe(false);
    }
    expect(handoffContext(hosted, "hosted", "https://review.example")).not.toContain("workingDirectory");
  });
  test("walkthroughs inspect the selected patch and write only the private summary", () => {
    const text = handoffContext(review, "local", "http://localhost:4848", "summary");
    expect(text).toContain("saved diff using get_review");
    expect(text).toContain("files or lines that deserve attention");
    expect(text).toContain("set_summary");
    expect(text).toContain("verified snapshotId");
    expect(text).toContain("exact-diff-hash");
    expect(text).not.toContain("PRIVATE DRAFT");
    expect(text).not.toContain("submit_review");
  });
  test("private discussion instructions match each transport", () => {
    const local = handoffContext(review, "local", "http://localhost:4848", "comment");
    const hosted = handoffContext(review, "hosted", "https://review.example", "comment");
    expect(local).toContain("add_comment");
    expect(local).toContain("only those commentIds");
    expect(hosted).toContain("comments array");
    expect(hosted).toContain("expectedRevision");
    expect(hosted).toContain("operationId");
    expect(hosted).toContain("parentReplyId");
    expect(hosted).not.toContain("add_comment");
  });
  test("long Unicode context is rejected by encoded URL length without truncation", () => {
    const text = "🔎".repeat(1000);
    const result = handoffLink("cursor", text, review, "local");
    expect(result.tooLong).toBe(true);
    expect(new URL(result.href).searchParams.get("text")).toBe(text);
  });
  test("file and review discussions have no fictional line-zero anchor in handoff", () => {
    const scoped = { ...review, threads: [
      { ...review.threads[0], subject: "file", line: 0 },
      { ...review.threads[0], id: "whole-review", subject: "review", fileKey: "", line: 0 },
    ] } as HandoffReview;
    const text = handoffContext(scoped, "local", "http://localhost:4848");
    expect(text).toContain('"subject": "file"');
    expect(text).toContain('"subject": "review"');
    expect(text).not.toContain('"line": 0');
  });
});

test("checkout-free walkthrough binds the saved snapshot without a local path", () => {
  const source = {
    kind: "bitbucket" as const, repository: "team/repo", url: "https://bitbucket.org/team/repo/pull-requests/8", number: 8,
    source: { repository: "fork/repo", branch: "topic", commit: "1111111" },
    destination: { repository: "team/repo", branch: "main", commit: "2222222" },
    title: "Sample", description: "", author: "", state: "OPEN", draft: false, reviewers: [],
  };
  const imported = { ...review, source, repoPath: "", snapshot: { ...review.snapshot, source, head: "1111111", base: "2222222" } };
  const prompt = handoffContext(imported, "local", "http://localhost:4848", "walkthrough");
  for (const value of [source.url, "fork/repo", "1111111", "2222222", "exact-diff-hash", "get_snapshot", "fileKey", "get_feedback", "nextOffset", "set_summary", "add_comment", "reply_to_thread"]) expect(prompt).toContain(value);
  for (const intent of ["walkthrough", "summary", "comment", "review", "chat", "address"] as const) {
    const text = handoffContext(imported, "local", "http://localhost:4848", intent);
    expect(text).toContain("get_snapshot");
    expect(text).not.toContain("get_review");
  }
  for (const value of ["workingDirectory", "mergeBase", "PRIVATE DRAFT"]) expect(prompt).not.toContain(value);
  for (const target of ["claude", "codex"] as const) {
    const link = new URL(handoffLink(target, prompt, imported, "local").href);
    expect(link.searchParams.has("path") || link.searchParams.has("folder")).toBe(false);
  }
});
