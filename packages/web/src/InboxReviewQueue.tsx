import { ArrowRight, ChevronRight, GitBranch, ListTree, MessageSquare } from "lucide-react";
import { getBranchRelationshipRows, useBranchRelationships, type BranchRowRelationship } from "./BranchRelationships";
import { ProjectIcon } from "./ProjectIcon";
import type { ProjectIconChoice } from "./project-preferences";
import { projectBranchReviews, projectLabel, reviewProject, shortDate } from "./review-utils";
import type { Review } from "./types";
import "./inbox-queue.css";

export type InboxDisplay = {
  groupByProject: boolean;
  showBranchRelationships: boolean;
  setGroupByProject: (value: boolean) => void;
  setShowBranchRelationships: (value: boolean) => void;
};

export function InboxReviewRow({ review, relationship, showProject = true, onSelect }: {
  review: Review;
  relationship?: BranchRowRelationship;
  showProject?: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button className="review-row" onClick={() => onSelect(review.id)}>
      <div className="review-icon" aria-hidden="true">
        {relationship?.lane ?? <GitBranch size={19} />}
      </div>
      <div className="review-row-content">
        <strong>{review.title || review.branch}</strong>
        <div>
          {showProject && <>
            <span className="inbox-row-project">{projectLabel(reviewProject(review))}</span>
            <span className="dot-separator">·</span>
          </>}
          <GitBranch size={12} />
          <code className="inbox-branch">{review.branch}</code>
          {review.baseRef && (
            <span className="inbox-base">
              <ArrowRight size={12} />
              <code>{review.baseRef.length > 20 ? review.baseRef.slice(0, 8) : review.baseRef}</code>
            </span>
          )}
          <span className="scope-tag">
            {review.source ? `Bitbucket #${review.source.number}` : review.scope === "working"
              ? "Working changes" : "Branch changes"}
          </span>
        </div>
        {relationship && <div className="inbox-review-relationship">{relationship.description}</div>}
      </div>
      {!!review.openThreadCount && <span className="inbox-thread-count"><MessageSquare size={12} />{review.openThreadCount}</span>}
      <time>{shortDate(review.lastActivity ?? review.updatedAt)}</time>
      <ChevronRight size={16} />
    </button>
  );
}

function reviewsByProject(items: Review[]) {
  const groups = new Map<string, Review[]>();
  for (const review of items) {
    const id = reviewProject(review);
    const group = groups.get(id);
    if (group) group.push(review);
    else groups.set(id, [review]);
  }
  return groups;
}

export function useInboxReviewQueue({ items, reviews, project, hosted, display }: {
  items: Review[];
  reviews: Review[];
  project: string | null;
  hosted: boolean;
  display: InboxDisplay;
}) {
  const groups = reviewsByProject(items);
  const grouped = !project && display.groupByProject;
  const graphProjects = new Map<string, Review[]>();
  if (!hosted) {
    for (const [id, group] of groups) {
      const localReviews = projectBranchReviews(reviews, id);
      if (localReviews.length > 1 && group.some(review => localReviews.includes(review))) {
        graphProjects.set(id, localReviews);
      }
    }
  }
  const graphs = useBranchRelationships(graphProjects, display.showBranchRelationships);
  const graphStatus = [...graphProjects.keys()].some(id => graphs.get(id)?.error)
    ? "Some branch relationships couldn’t load."
    : [...graphProjects.keys()].some(id => !graphs.has(id)) ? "Reading saved branches…" : null;

  function sectionsFor(visible: Review[]) {
    const visibleGroups = visible === items ? groups : reviewsByProject(visible);
    const graphRows = new Map([...graphs].flatMap(([id, result]) => {
      const projectReviews = graphProjects.get(id);
      const visibleReviews = visibleGroups.get(id);
      if (!display.showBranchRelationships || !result.graph || !projectReviews || !visibleReviews) return [];
      return [[id, getBranchRelationshipRows({
        graph: result.graph, reviews: visibleReviews, projectReviews, showLanes: grouped || !!project,
      })] as const];
    }));
    if (grouped) return [...visibleGroups].map(([id, group]) => ({
      id,
      rows: graphRows.get(id) ?? group.map(review => ({ review, relationship: undefined })),
    }));
    const relationships = new Map([...graphRows.values()].flatMap(rows =>
      rows.map(({ review, relationship }) => [review.id, relationship] as const)));
    const rows = (project && graphRows.get(project)) ||
      visible.map(review => ({ review, relationship: relationships.get(review.id) }));
    return [{ id: null, rows }];
  }
  return { sections: sectionsFor(items), sectionsFor, hasGraphProjects: graphProjects.size > 0, graphStatus };
}

export function InboxReviewQueue({ model, project, display, icons, onSelect }: {
  model: ReturnType<typeof useInboxReviewQueue>;
  project: string | null;
  display: InboxDisplay;
  icons: Record<string, ProjectIconChoice>;
  onSelect: (id: string) => void;
}) {
  const { sections, hasGraphProjects, graphStatus } = model;
  const names = sections.flatMap(({ id }) => id === null ? [] : [projectLabel(id)]);
  return <>
    {(!project || hasGraphProjects) && <div className="inbox-queue-options" role="group" aria-label="Review display">
      {!project && <button type="button" className="inbox-queue-option" aria-pressed={display.groupByProject}
        onClick={() => display.setGroupByProject(!display.groupByProject)}>
        <ListTree size={14} aria-hidden="true" />Group by project
      </button>}
      {hasGraphProjects && <button type="button" className="inbox-queue-option" aria-label="Show branch relationships"
        aria-pressed={display.showBranchRelationships} onClick={() => display.setShowBranchRelationships(!display.showBranchRelationships)}>
        <GitBranch size={14} aria-hidden="true" />Branch relationships
      </button>}
      {display.showBranchRelationships && graphStatus && <span className="inbox-queue-status" role="status">{graphStatus}</span>}
    </div>}
    {sections.map(({ id, rows }) => {
      if (id === null) return rows.map(({ review, relationship }) => (
        <InboxReviewRow key={review.id} review={review} relationship={relationship} showProject={!project} onSelect={onSelect} />
      ));
      const name = projectLabel(id);
      const path = id.replace(/[\\/]\.git$/, "");
      const disambiguate = names.filter(other => other === name).length > 1;
      return <div className="inbox-project-group" key={id}>
        <div className="inbox-project-heading" title={path}>
          <ProjectIcon choice={icons[id]} size={14} />
          <h3>{name}</h3>
          {disambiguate && <span className="inbox-project-path">{path}</span>}
          <span className="inbox-project-count">{rows.length}</span>
        </div>
        {rows.map(({ review, relationship }) => (
          <InboxReviewRow key={review.id} review={review} relationship={relationship} showProject={false} onSelect={onSelect} />
        ))}
      </div>;
    })}
  </>;
}
