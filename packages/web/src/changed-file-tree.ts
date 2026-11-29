import type { DiffFile } from "./types";

export interface FileDirectory {
  directories: Map<string, FileDirectory>;
  files: DiffFile[];
}

export function isTestPath(path: string) {
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  const testDirectory = /^(?:__tests__|__snapshots__|tests?|specs?|e2e|cypress|androidTest|testFixtures|(?:unit|integration|functional|ui)[-_]?tests?)$/i;
  if (parts.some(part => testDirectory.test(part) || part.endsWith("Tests"))) return true;
  const stem = name.replace(/\.[^.]+$/, "");
  return /(?:^|[._-])(?:tests?|spec|e2e|cy)(?:[._-]|$)/i.test(stem) ||
    /(?:Tests?|Specs?)$/.test(stem) || /^(?:Test|Spec)[A-Z0-9]/.test(stem);
}

export function buildChangedFileTree(files: DiffFile[], groupTests = false) {
  const directory = (): FileDirectory => ({ directories: new Map(), files: [] });
  const root = directory();
  const testRoot = directory();
  const testFileKeys = new Set<string>();
  for (const file of files) {
    const test = groupTests && isTestPath(file.path);
    if (test) testFileKeys.add(file.key);
    let parent = test ? testRoot : root;
    for (const part of file.path.split("/").slice(0, -1)) {
      let child = parent.directories.get(part);
      if (!child) {
        child = directory();
        parent.directories.set(part, child);
      }
      parent = child;
    }
    parent.files.push(file);
  }

  const orderedFiles: DiffFile[] = [];
  function order(node: FileDirectory) {
    node.directories = new Map([...node.directories].sort(([a], [b]) => a.localeCompare(b)));
    for (const child of node.directories.values()) order(child);
    orderedFiles.push(...node.files);
  }
  order(root);
  order(testRoot);
  return { root, testRoot, testFileKeys, orderedFiles };
}
