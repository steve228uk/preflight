import { expect, test } from "bun:test";
import { buildChangedFileTree, isTestPath } from "./changed-file-tree";
import type { DiffFile } from "./types";

test("groups common test conventions without matching production filenames containing test", () => {
  for (const path of [
    "src/worker.test.ts", "ui/page.spec.tsx", "ui/login.cy.js", "api/routes_test.go",
    "spec/models/item_spec.rb", "services/test_users.py", "src/AccountTest.java",
    "PackageTests/Example.swift", "app/src/androidTest/java/App.kt", "src/__tests__/worker.js",
  ]) expect(isTestPath(path)).toBe(true);
  for (const path of ["src/contest.ts", "src/latest.go", "testimonials/view.ts", "src/Specification.java"]) {
    expect(isTestPath(path)).toBe(false);
  }
});

test("only partitions the tree and reading order when enabled", () => {
  const files = ["a/file.spec.ts", "b/file.ts", "root.txt"].map(path => ({ path, key: path } as DiffFile));
  expect(buildChangedFileTree(files).orderedFiles).toEqual(files);
  const { root, orderedFiles, testRoot, testFileKeys } = buildChangedFileTree(files, true);
  expect(orderedFiles).toEqual([files[1], files[2], files[0]]);
  expect([...root.directories.keys()]).toEqual(["b"]);
  expect(testRoot.directories.get("a")?.files).toEqual([files[0]]);
  expect([...testFileKeys]).toEqual([files[0].key]);
});
