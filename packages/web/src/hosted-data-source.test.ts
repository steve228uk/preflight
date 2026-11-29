import { afterEach, describe, expect, test } from "bun:test";
import { createHostedDataSource } from "./hosted-data-source";
import type { ReviewDetail } from "./types";
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const review = {
  id: "review",
  revision: 3,
  threads: [],
  snapshot: { id: "snap" },
  submissions: [],
} as unknown as ReviewDetail;
function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}
describe("hosted saved-review adapter", () => {
  test("drafts are private browser state until an atomic submit", async () => {
    const bodies: Record<string, unknown>[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body as string));
        return Response.json({ revision: 4 });
      }
      return Response.json(review);
    }) as unknown as typeof fetch;
    const store = storage(),
      source = createHostedDataSource(store, "owner");
    const draft = await source.comment("review", {
      snapshotId: "snap",
      fileKey: "file",
      side: "new",
      line: 2,
      body: "Check this",
    });
    expect(bodies).toHaveLength(0);
    expect((await source.getReview("review")).threads).toHaveLength(1);
    await source.submit("review", "snap", "request_changes", [draft.id]);
    expect(bodies[0].expectedRevision).toBe(3);
    expect(bodies[0].comments).toEqual([
      { fileKey: "file", side: "new", line: 2, body: "Check this" },
    ]);
    expect((await source.getReview("review")).threads).toHaveLength(0);
  });
  test("failed submits preserve drafts and reuse identical operation IDs after response loss", async () => {
    const bodies: Record<string, unknown>[] = [];
    let fail = true;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body as string));
        if (fail) throw new TypeError("Network interrupted");
        return Response.json({ revision: 4 });
      }
      return Response.json({ ...review, revision: fail ? 3 : 4 });
    }) as unknown as typeof fetch;
    const source = createHostedDataSource(storage());
    const draft = await source.comment("review", {
      snapshotId: "snap",
      fileKey: "file",
      side: "old",
      line: 1,
      body: "Keep draft",
    });
    await expect(
      source.submit("review", "snap", "comment", [draft.id]),
    ).rejects.toThrow("Network interrupted");
    expect((await source.getReview("review")).threads).toHaveLength(1);
    fail = false;
    await source.getReview("review");
    await source.submit("review", "snap", "comment", [draft.id]);
    expect(bodies[0].operationId).toBe(bodies[1].operationId);
    expect(bodies[1].expectedRevision).toBe(3);
  });
  test("drafts are isolated by signed-in owner", async () => {
    globalThis.fetch = (async () =>
      Response.json(review)) as unknown as typeof fetch;
    const store = storage();
    await createHostedDataSource(store, "one").comment("review", {
      snapshotId: "snap",
      fileKey: "file",
      side: "new",
      line: 1,
      body: "Private",
    });
    expect(
      (await createHostedDataSource(store, "two").getReview("review")).threads,
    ).toHaveLength(0);
  });
  test("editing and deleting drafts stay in the browser and scoped to the owner", async () => {
    let requests = 0;
    globalThis.fetch = (async () => {
      requests++;
      return Response.json(review);
    }) as unknown as typeof fetch;
    const store = storage();
    const owner = createHostedDataSource(store, "one");
    const other = createHostedDataSource(store, "two");
    const draft = await owner.comment("review", {
      snapshotId: "snap",
      fileKey: "file",
      side: "new",
      line: 5,
      body: "Initial draft",
    });
    await expect(other.editComment("review", draft.id, "Other owner")).rejects.toThrow("no longer available");
    await other.deleteComment("review", draft.id);
    const markdown = "    const snapshot = 1;\n\nRevised draft";
    await owner.editComment("review", draft.id, markdown);
    expect(requests).toBe(0);
    expect((await owner.getReview("review")).threads).toEqual([{ ...draft, body: markdown }]);
    await owner.deleteComment("review", draft.id);
    expect(requests).toBe(1);
    expect((await owner.getReview("review")).threads).toEqual([]);
  });
});

test("bodyless mutations send the required JSON object", async () => {
  const { localDataSource } = await import("./data-source");
  let sent: RequestInit | undefined;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent = init;
    return Response.json({});
  }) as unknown as typeof fetch;
  await localDataSource.capture("review");
  expect(sent?.headers).toEqual({ "Content-Type": "application/json" });
  expect(sent?.body).toBe("{}");
});

test("file and review drafts preserve subjects through private storage and atomic submission", async () => {
  const posts: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(init.body as string));
      return Response.json({ revision: 4 });
    }
    return Response.json(review);
  }) as typeof fetch;
  const store = storage(),
    source = createHostedDataSource(store);
  const file = await source.comment("review", {
    subject: "file",
    snapshotId: "snap",
    fileKey: "file",
    side: "new",
    line: 0,
    body: "File feedback",
  });
  const general = await source.comment("review", {
    subject: "review",
    snapshotId: "snap",
    fileKey: "",
    side: "new",
    line: 0,
    body: "Review feedback",
  });
  const reloaded = createHostedDataSource(store);
  expect(
    (await reloaded.getReview("review")).threads.map(
      (thread) => thread.subject,
    ),
  ).toEqual(["file", "review"]);
  expect(posts).toHaveLength(0);
  await reloaded.submit("review", "snap", "comment", [file.id, general.id]);
  expect(posts[0].comments).toEqual([
    {
      subject: "file",
      fileKey: "file",
      side: "new",
      line: 0,
      body: "File feedback",
    },
    {
      subject: "review",
      fileKey: "",
      side: "new",
      line: 0,
      body: "Review feedback",
    },
  ]);
  expect((await reloaded.getReview("review")).threads).toHaveLength(0);
});

test("nested reply and reaction mutations carry target identity and advance hosted revision", async () => {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      writes.push({ path: String(url), body: JSON.parse(init.body as string) });
      return Response.json({ revision: 3 + writes.length });
    }
    return Response.json({ ...review, threads: [{ id: "thread" }] });
  }) as typeof fetch;
  const source = createHostedDataSource(storage());
  await source.getReview("review");
  await source.reply("thread", "Nested reply", "parent");
  await source.reaction("thread", {
    replyId: "child",
    emoji: "👍",
    active: true,
  });
  expect(writes[0].body.parentReplyId).toBe("parent");
  expect(writes[0].body.expectedRevision).toBe(3);
  expect(writes[1].path).toBe("/api/v1/threads/thread/reactions");
  expect(writes[1].body).toMatchObject({
    reviewId: "review",
    replyId: "child",
    emoji: "👍",
    active: true,
    expectedRevision: 4,
  });
});
