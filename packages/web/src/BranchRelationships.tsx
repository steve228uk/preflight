import { useEffect, useState, type ReactNode } from "react";
import type { BranchGraph } from "../../core/src/branch-relationships";
import { branchLayout } from "./branch-layout";
import type { Review } from "./types";
import "./branch-relationships.css";

type GraphResult = { graph: BranchGraph | null; error?: string };
type GraphTarget = { project: string; anchor: string; revision: string };
type SavedGraph = GraphResult & { revision: string };

export type BranchRowRelationship = { lane?: ReactNode; description: ReactNode };

export function useBranchRelationships(projectReviews: Map<string, Review[]>, enabled: boolean) {
  const [saved, setSaved] = useState(() => new Map<string, SavedGraph>());
  const targets: GraphTarget[] = !enabled ? [] : [...projectReviews]
    .filter(([, reviews]) => reviews.length > 1)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([project, reviews]) => {
      const versions = reviews.map(review => [review.id, review.latestSnapshotId] as const)
        .sort(([left], [right]) => left.localeCompare(right));
      return { project, anchor: versions[0]![0], revision: JSON.stringify(versions) };
    });
  const targetKey = JSON.stringify(targets);

  useEffect(() => {
    const controller = new AbortController();
    const requested = (JSON.parse(targetKey) as GraphTarget[]).filter(({ project, revision }) => {
      const result = saved.get(project);
      return result?.revision !== revision || !result.graph;
    });
    const failed = requested.filter(({ project, revision }) => {
      const result = saved.get(project);
      return result?.revision === revision && !result.graph;
    });
    if (failed.length) setSaved(previous => {
      const next = new Map(previous);
      for (const { project } of failed) next.delete(project);
      return next;
    });
    for (const { project, anchor, revision } of requested) {
      const save = (result: GraphResult) => {
        if (!controller.signal.aborted) {
          setSaved(previous => new Map(previous).set(project, { ...result, revision }));
        }
      };
      fetch(`/api/v1/reviews/${encodeURIComponent(anchor)}/branch-relationships`, { signal: controller.signal })
        .then(response => {
          if (!response.ok) throw new Error();
          return response.json() as Promise<BranchGraph>;
        })
        .then(graph => save({ graph }))
        .catch(() => save({ graph: null, error: "Couldn’t load branch relationships." }));
    }
    return () => controller.abort();
  }, [targetKey]);

  const available = new Map<string, GraphResult>();
  for (const { project, revision } of targets) {
    const entry = saved.get(project);
    if (entry?.revision === revision) available.set(project, entry);
  }
  return available;
}

type Edge = { from: number; to: number; lane: number; merge: boolean };
type RelationshipRow = { review: Review; relationship?: BranchRowRelationship };
const spine = 22;

function LaneSegment({ index, edges, laneCount, merge }: {
  index: number; edges: Edge[]; laneCount: number; merge: boolean;
}) {
  return (
    <span className="review-relationship-lane" aria-hidden="true">
      <svg className="review-relationship-lines" viewBox="0 0 30 100" preserveAspectRatio="none">
        {edges.filter(edge => edge.from <= index && edge.to >= index).map(edge => {
          const x = spine - 18 * (edge.lane / laneCount);
          const d = edge.from === index ? `M ${spine} 50 C ${x} 50 ${x} 78 ${x} 100` :
            edge.to === index ? `M ${x} 0 C ${x} 22 ${x} 50 ${spine} 50` : `M ${x} 0 V 100`;
          return <path key={edge.from + "/" + edge.to} d={d} vectorEffect="non-scaling-stroke"
            data-tone={edge.lane ? (edge.lane - 1) % 3 : undefined} data-merge={edge.merge || undefined} />;
        })}
      </svg>
      <span className="review-relationship-node" data-merge={merge || undefined} />
    </span>
  );
}

export function getBranchRelationshipRows({ graph, reviews, projectReviews, showLanes }: {
  graph?: BranchGraph | null;
  reviews: Review[];
  projectReviews: Review[];
  showLanes: boolean;
}): RelationshipRow[] {
  if (!graph) return reviews.map(review => ({ review }));

  const layout = branchLayout(graph, projectReviews);
  const branches = new Map(graph.branches.map(branch => [branch.id, branch]));
  const visible = new Map(reviews.map(review => [review.id, review]));
  const layoutRows = new Map(layout.rows.flatMap(row => row.id ? [[row.id, row] as const] : []));
  const ordered = graph.verified || layout.hasSuggestedOrder ? [
    ...layout.rows.flatMap(row => row.id && visible.has(row.id) ? [visible.get(row.id)!] : []),
    ...reviews.filter(review => !layoutRows.has(review.id)),
  ] : reviews;
  const positions = new Map(ordered.map((review, index) => [review.id, index]));
  const isMerge = (id: string) => new Set(layout.parents(id).map(parent => branches.get(parent)?.head)).size > 1;
  const edges: Edge[] = [];
  if (showLanes && graph.verified) {
    for (const edge of layout.edges) {
      const fromId = layout.rows[edge.from]?.id;
      const toId = layout.rows[edge.to]?.id;
      const from = fromId ? positions.get(fromId) : undefined;
      const to = toId ? positions.get(toId) : undefined;
      if (from !== undefined && to !== undefined && toId) {
        edges.push({ from, to, lane: to === from + 1 ? 0 : edge.lane, merge: isMerge(toId) });
      }
    }
  }
  const laneCount = Math.max(1, ...edges.map(edge => edge.lane));
  return ordered.map((review, index): RelationshipRow => {
    const id = review.id;
    const branch = branches.get(id);
    const row = layoutRows.get(id);
    if (!branch || !row) return { review };
    const parents = layout.parents(id).map(parent => branches.get(parent)!.branch);
    const merge = isMerge(id);
    const step = layout.hasSuggestedOrder ? "Suggested step" : graph.verified ? "Review step" : "";
    const base = graph.verified ? "Base" : "Saved base";
    const detail = [
      step && row.step ? `${step} ${row.step}` : "",
      parents.length ? `Depends on ${parents.join(", ")}` : `${base} ${branch.baseRef}`,
      merge ? "Merge" : "",
    ].filter(Boolean).join(" · ");
    const tooltip = graph.verified ? detail : detail + " · Git ancestry unavailable";
    return {
      review,
      relationship: {
        lane: edges.length ? <LaneSegment index={index} edges={edges} laneCount={laneCount} merge={merge} /> : undefined,
        description: <span className="review-relationship-description" title={tooltip}>{detail}</span>,
      },
    };
  });
}
