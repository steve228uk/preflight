import { reviewProject } from "../../core/src/review-project";
import type { DiffFile, Review } from "./types";
export type Anchor = {
  side: "old" | "new";
  line: number;
  endLine?: number;
  snapshotId?: string;
};
export { nameOf, projectLabel, reviewProject } from "../../core/src/review-project";
export function projectBranchReviews(reviews: Review[], project: string | null) {
  return project ? reviews.filter(review =>
    review.status !== "archived" && !review.source && review.repoIdentity === project && reviewProject(review) === project
  ) : [];
}
export function shortDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
export function viewedKey(reviewId: string, file: DiffFile) {
  let value = 2166136261;
  for (let i = 0; i < file.diff.length; i++) {
    value ^= file.diff.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return `${reviewId}:${file.key}:${value >>> 0}`;
}
export function validAnchor(file: DiffFile, anchor: Anchor) {
  const end = anchor.endLine ?? anchor.line;
  if (
    !Number.isInteger(anchor.line) ||
    anchor.line < 1 ||
    !Number.isInteger(end) ||
    end < anchor.line ||
    end - anchor.line >= file.lines.length
  )
    return false;
  const lines = new Set(
    file.lines.filter((row) => row.side === anchor.side).map((row) => row.line),
  );
  for (let line = anchor.line; line <= end; line++)
    if (!lines.has(line)) return false;
  return true;
}

export const inboxGroups = [
  { key: "needs_review", label: "Needs your review" },
  { key: "waiting_on_agent", label: "Waiting on agent" },
  { key: "approved", label: "Approved" },
  { key: "stale", label: "Stale" },
  { key: "archived", label: "Archived" },
] as const;
export function inboxGroup(review: import("./types").Review) {
  return review.status === "archived"
    ? "archived"
    : (review.inboxState ?? "needs_review");
}

export function needsMyReview(review: import("./types").Review) {
  const group = inboxGroup(review);
  return group === "needs_review" || group === "stale";
}

export function threadLocation(
  thread: import("./types").Thread,
  files: readonly Pick<DiffFile, "key" | "path">[],
) {
  if (thread.subject === "review") return "Whole review";
  const path =
    files.find((file) => file.key === thread.fileKey)?.path ?? thread.fileKey;
  return thread.subject === "file"
    ? `${path} · Whole file`
    : `${path}:${thread.line}${thread.endLine && thread.endLine !== thread.line ? `–${thread.endLine}` : ""}`;
}
