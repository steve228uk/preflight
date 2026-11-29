import type { BranchGraph } from "../../core/src/branch-relationships";

type ReviewSummary = { id: string; summary: string };

export const reviewOrderLine = /^\s*(?:\*\*)?Review order:(?:\*\*)?([^\n]+)/im;

const ticket = /\b[A-Z][A-Z0-9]*-\d+\b/;

export function suggestedReviewOrder(graph: BranchGraph, reviews: ReviewSummary[]): string[] | undefined {
  const orders = new Set<string>();
  for (const review of reviews) {
    const line = review.summary?.match(reviewOrderLine)?.[1];
    if (!line) continue;
    const ids = line.split(/\s*(?:→|->)\s*/).map((entry, index) => {
      const match = /^\s*(\d+)[.)]?\s+([^\s()]+)/.exec(entry);
      if (!match || Number(match[1]) !== index + 1) return undefined;
      const label = match[2]!.replace(/^`|`$/g, "");
      const matches = graph.branches.filter(branch => branch.branch === label || branch.branch.match(ticket)?.[0] === label);
      return matches.length === 1 ? matches[0]!.id : undefined;
    });
    if (ids.length === graph.branches.length && ids.every(Boolean) && new Set(ids).size === ids.length &&
      ids.every((id, index) => (graph.parents[id!] ?? []).every(parent => ids.indexOf(parent) < index))) {
      orders.add(JSON.stringify(ids));
    }
  }
  return orders.size === 1 ? JSON.parse([...orders][0]!) : undefined;
}

export function branchLayout(graph: BranchGraph, reviews: ReviewSummary[]) {
  const branches = new Map(graph.branches.map(branch => [branch.id, branch]));
  const parents = (id: string) => (graph.parents[id] ?? []).filter(parent => branches.has(parent));
  const stages = new Map<string, number>();
  function stage(id: string): number {
    const known = stages.get(id);
    if (known !== undefined) return known;
    const value = 1 + Math.max(0, ...parents(id).map(stage));
    stages.set(id, value);
    return value;
  }

  const order = suggestedReviewOrder(graph, reviews);
  const ordered = order ? order.map(id => branches.get(id)!) :
    [...graph.branches].sort((a, b) => stage(a.id) - stage(b.id) || a.branch.localeCompare(b.branch));

  const bases = new Map<string, number>();
  const rows: Array<{ label: string; hash: string | null; id?: string; step?: number }> = [];
  const positions = new Map<string, number>();
  const edges: Array<{ from: number; to: number; lane: number }> = [];
  for (const branch of ordered) {
    const ancestors = parents(branch.id);
    const base = JSON.stringify([branch.baseRef, branch.base]);
    if (!ancestors.length && !bases.has(base)) {
      bases.set(base, rows.length);
      rows.push({ label: branch.baseRef, hash: branch.base });
    }
    const to = rows.length;
    positions.set(branch.id, to);
    rows.push({ label: branch.branch, hash: branch.head, id: branch.id, step: order ? order.indexOf(branch.id) + 1 : stage(branch.id) });
    for (const from of ancestors.length ? ancestors.map(id => positions.get(id)!) : [bases.get(base)!]) {
      edges.push({ from, to, lane: 0 });
    }
  }

  // Adjacent nodes in a chain share the main line. Other edges arc to the left.
  const lanes: number[] = [];
  for (const edge of [...edges].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (edge.to === edge.from + 1) continue;
    const free = lanes.findIndex(end => end <= edge.from);
    const lane = free === -1 ? lanes.length : free;
    lanes[lane] = edge.to;
    edge.lane = lane + 1;
  }
  return { rows, edges, hasSuggestedOrder: !!order, laneCount: lanes.length, parents };
}
