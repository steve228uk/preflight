export type SavedBranch = {
  id: string;
  branch: string;
  baseRef: string;
  head: string | null;
  base: string | null;
};
export type BranchGraph = {
  branches: SavedBranch[];
  parents: Record<string, string[]>;
  verified: boolean;
};

/** Each edge names the nearest saved ancestor(s), even across merge commits. */
export function nearestSavedParents(branches: SavedBranch[], history: string): Record<string, string[]> {
  const commits = new Map(history.trim().split('\n').map(line => {
    const [commit, ...parents] = line.split(' ');
    return [commit, parents] as const;
  }));
  const heads = new Set(branches.map(branch => branch.head).filter((id): id is string => !!id));
  const ancestors = new Map<string, Set<string>>();
  for (const head of heads) {
    const found = new Set<string>();
    const visited = new Set<string>();
    const queue = [...(commits.get(head) ?? [])];
    while (queue.length) {
      const commit = queue.pop()!;
      if (visited.has(commit)) continue;
      visited.add(commit);
      if (heads.has(commit)) found.add(commit);
      for (const parent of commits.get(commit) ?? []) queue.push(parent);
    }
    ancestors.set(head, found);
  }
  return Object.fromEntries(branches.map(branch => {
    const all = ancestors.get(branch.head ?? '') ?? new Set<string>();
    const nearest = new Set(all);
    for (const head of all) for (const older of ancestors.get(head) ?? []) nearest.delete(older);
    return [branch.id, branches.filter(parent => parent.head && nearest.has(parent.head)).map(parent => parent.id)];
  }));
}
