import { expect, test } from "bun:test";
import type { BranchGraph } from "../../core/src/branch-relationships";
import { branchLayout } from "./branch-layout";

const graph: BranchGraph = {
  verified: true,
  branches: [
    { id: "a", branch: "work/TKT-1-base", baseRef: "main", base: "base", head: "a" },
    { id: "b", branch: "work/TKT-2-sibling", baseRef: "main", base: "base", head: "b" },
    { id: "c", branch: "work/TKT-3-stacked", baseRef: "work/TKT-1-base", base: "a", head: "c" },
    { id: "merge", branch: "integration/release", baseRef: "main", base: "base", head: "merge" },
  ],
  parents: { a: [], b: [], c: ["a"], merge: ["b", "c"] },
};

test("suggested review order never changes the saved stack and merge edges", () => {
  const layout = branchLayout(graph, [
    { id: "a", summary: "**Review order:** 1 TKT-1 → 2 TKT-3 → 3 TKT-2 → 4 integration/release (merge fixes only)." },
  ]);
  expect(layout.hasSuggestedOrder).toBe(true);
  expect(layout.rows.map(row => row.id)).toEqual([undefined, "a", "c", "b", "merge"]);
  expect(layout.edges.map(edge => [edge.from, edge.to])).toEqual([[0, 1], [1, 2], [0, 3], [3, 4], [2, 4]]);
});

test("conflicting or inverted orders fall back to dependency steps", () => {
  const recommended = { id: "a", summary: "Review order: 1 TKT-1 → 2 TKT-3 → 3 TKT-2 → 4 integration/release" };
  const conflict = { id: "b", summary: "Review order: 1 TKT-2 → 2 TKT-1 → 3 TKT-3 → 4 integration/release" };
  const inverted = { id: "c", summary: "Review order: 1 TKT-3 → 2 TKT-1 → 3 TKT-2 → 4 integration/release" };
  for (const reviews of [[recommended, conflict], [inverted]]) {
    const layout = branchLayout(graph, reviews);
    expect(layout.hasSuggestedOrder).toBe(false);
    expect(layout.rows.filter(row => row.id).map(row => row.step)).toEqual([1, 1, 2, 3]);
  }
});
