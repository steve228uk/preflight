import { expect, test } from "bun:test";
import { orderedReplies } from "./discussion-utils";
import { threadLocation } from "./review-utils";
import type { Reply, Thread } from "./types";
const reply = (id: string, parentReplyId?: string): Reply => ({
  id,
  parentReplyId,
  body: id,
  createdAt: "2026-01-01",
});
test("nested replies retain order with bounded indentation and malformed graph recovery", () => {
  const result = orderedReplies([
    reply("child", "root"),
    reply("root"),
    reply("deep", "child"),
    reply("deeper", "deep"),
    reply("orphan", "missing"),
    reply("cycle-a", "cycle-b"),
    reply("cycle-b", "cycle-a"),
  ]);
  expect(result.map(({ reply }) => reply.id)).toEqual([
    "root",
    "child",
    "deep",
    "deeper",
    "orphan",
    "cycle-a",
    "cycle-b",
  ]);
  expect(Math.max(...result.map(({ depth }) => depth))).toBe(2);
  expect(new Set(result.map(({ reply }) => reply.id)).size).toBe(7);
});
test("file and review discussion labels never expose synthetic line zero", () => {
  const thread = { fileKey: "src/a.ts", line: 0 } as Thread;
  expect(threadLocation({ ...thread, subject: "file" }, [])).toBe(
    "src/a.ts · Whole file",
  );
  expect(threadLocation({ ...thread, subject: "review" }, [])).toBe(
    "Whole review",
  );
  expect(threadLocation({ ...thread, line: 12, endLine: 14 }, [])).toBe(
    "src/a.ts:12–14",
  );
});
