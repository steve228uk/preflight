import { useEffect, useState } from "react";
import type { BranchGraph } from "../../core/src/branch-relationships";
import { reviewOrderLine, suggestedReviewOrder } from "./branch-layout";
import { request } from "./data-source";
import { projectBranchReviews, reviewProject } from "./review-utils";
import type { Review } from "./types";

export function reviewSequence(reviewId: string | null, order: readonly Review[]) {
  const index = order.findIndex(review => review.id === reviewId);
  if (index < 0) return undefined;
  return { position: index + 1, total: order.length, previous: order[index - 1], next: order[index + 1] };
}

export function useSuggestedReviewSequence(reviewId: string | null, reviews: Review[]) {
  const current = reviewId ? reviews.find(review => review.id === reviewId) : undefined;
  const project = current && !current.source && current.status !== "archived" ? reviewProject(current) : null;
  const group = projectBranchReviews(reviews, project);
  const ids = group.map(review => review.id).sort();
  const anchorId = ids[0];
  const revision = group.length > 1 && group.some(review => reviewOrderLine.test(review.summary ?? ""))
    ? JSON.stringify(group.map(review => [review.id, review.latestSnapshotId]).sort())
    : null;
  const [saved, setSaved] = useState<{ revision: string; graph: BranchGraph | null }>();

  useEffect(() => {
    if (!revision || !anchorId) return;
    let active = true;
    request<BranchGraph>(`/reviews/${encodeURIComponent(anchorId)}/branch-relationships`)
      .then(graph => { if (active) setSaved({ revision, graph }); })
      .catch(() => { if (active) setSaved({ revision, graph: null }); });
    return () => { active = false; };
  }, [revision, anchorId]);

  if (!revision) return { pending: false };
  if (saved?.revision !== revision) return { pending: true };
  const { graph } = saved;
  if (!graph || graph.branches.length !== group.length ||
      graph.branches.some(branch => !group.some(review => review.id === branch.id))) return { pending: false };
  const order = suggestedReviewOrder(graph, group)?.map(id => group.find(review => review.id === id)!);
  return { pending: false, sequence: order ? reviewSequence(reviewId, order) : undefined };
}
