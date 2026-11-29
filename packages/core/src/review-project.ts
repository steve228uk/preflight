type ProjectReview = {
  source?: { repository: string };
  repoIdentity?: string;
  repoPath: string;
};

export function nameOf(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}
export function reviewProject(review: ProjectReview) {
  if (review.source) return review.source.repository;
  // Local reviews already store the shared Git directory of linked worktrees.
  const identity = review.repoIdentity;
  return identity && isLocalPath(identity) ? identity : review.repoPath;
}
function isLocalPath(path: string) {
  return /^(?:[a-z]:[\\/]|[\\/])/i.test(path);
}
export function projectLabel(project: string) {
  if (!isLocalPath(project)) return project;
  return nameOf(project.replace(/[\\/]\.git$/, "") || project);
}
