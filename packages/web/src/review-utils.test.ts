import { describe, expect, test } from "bun:test";
import { validAnchor, viewedKey } from "./review-utils";
import type { DiffFile } from "./types";
const file: DiffFile = {
  key: "a",
  path: "src/café.ts",
  oldPath: "src/old.ts",
  status: "R",
  diff: "a diff",
  lines: [
    { side: "old", line: 10, text: "old", type: "delete" },
    { side: "new", line: 10, text: "new", type: "add" },
    { side: "new", line: 11, text: "context", type: "context" },
    { side: "new", line: 20, text: "later hunk", type: "add" },
  ],
};
describe("canonical snapshot anchors", () => {
  test("accepts existing line on its exact side", () => {
    expect(validAnchor(file, { side: "old", line: 10 })).toBe(true);
    expect(validAnchor(file, { side: "old", line: 11 })).toBe(false);
  });
  test("allows contiguous ranges but not omitted hunk gaps", () => {
    expect(validAnchor(file, { side: "new", line: 10, endLine: 11 })).toBe(
      true,
    );
    expect(validAnchor(file, { side: "new", line: 11, endLine: 20 })).toBe(
      false,
    );
  });
  test("rejects invalid numbers and reversed ranges", () => {
    for (const line of [0, -1, NaN, 1.5, Infinity])
      expect(validAnchor(file, { side: "new", line })).toBe(false);
    expect(validAnchor(file, { side: "new", line: 11, endLine: 10 })).toBe(
      false,
    );
  });
  test("deleted file cannot accept new-side comments", () => {
    const deleted = {
      ...file,
      status: "D",
      lines: file.lines.filter((line) => line.side === "old"),
    };
    expect(validAnchor(deleted, { side: "old", line: 10 })).toBe(true);
    expect(validAnchor(deleted, { side: "new", line: 10 })).toBe(false);
  });
  test("binary files cannot invent line anchors", () => {
    expect(validAnchor({ ...file, lines: [] }, { side: "new", line: 1 })).toBe(
      false,
    );
  });
});
describe("viewed markers", () => {
  test("survive unrelated snapshots but reset when file content changes", () => {
    const key = viewedKey("review", file);
    expect(viewedKey("review", { ...file })).toBe(key);
    expect(viewedKey("review", { ...file, diff: "changed" })).not.toBe(key);
    expect(viewedKey("other review", file)).not.toBe(key);
  });
});

test("inbox groups use cached projection and preserve archived reviews", async () => {
  const { inboxGroup } = await import("./review-utils");
  const review = {
    status: "open",
    inboxState: "waiting_on_agent",
  } as import("./types").Review;
  expect(inboxGroup(review)).toBe("waiting_on_agent");
  expect(inboxGroup({ ...review, status: "archived" })).toBe("archived");
  expect(inboxGroup({ ...review, inboxState: undefined })).toBe("needs_review");
});
