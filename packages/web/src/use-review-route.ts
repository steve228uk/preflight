import { useCallback, useEffect, useState } from "react";
import { readReviewRoute, reviewUrl, type ReviewSection, type WorkspacePage } from "./review-route";
import { WorkspaceHistory, type InboxFilter } from "./workspace-history";

export function useReviewRoute(defaultSection: ReviewSection = "overview") {
  const [navigation] = useState(() => {
    let storage: Storage | undefined;
    try { storage = sessionStorage; } catch {}
    return new WorkspaceHistory(history, storage);
  });
  const [route, setRoute] = useState<{
    page: WorkspacePage; id: string | null; section: ReviewSection;
  } & ReturnType<WorkspaceHistory["read"]>>(() => ({...readReviewRoute(new URL(location.href), defaultSection), ...navigation.read()}));

  useEffect(() => {
    function syncLocation() {
      const current = new URL(location.href);
      const next = readReviewRoute(current, defaultSection);
      const canonical = reviewUrl(current, next.id, next.section, next.page);
      if (canonical.href !== current.href) history.replaceState(history.state, "", canonical);
      setRoute({...next, ...navigation.read()});
    }
    syncLocation();
    window.addEventListener("popstate", syncLocation);
    return () => window.removeEventListener("popstate", syncLocation);
  }, [navigation, defaultSection]);

  const navigate = useCallback((id: string | null, section: ReviewSection, page: WorkspacePage, filter: InboxFilter, hash = "") => {
    const next = reviewUrl(new URL(location.href), id, section, page);
    next.hash = hash;
    const current = navigation.read();
    if (next.href === location.href && current.project === filter.project && current.attentionOnly === filter.attentionOnly) return;
    setRoute({id, section, page, ...navigation.push(next, filter)});
  }, [navigation]);
  const {project, attentionOnly} = route;
  const setSelectedId = useCallback((id: string | null, selectedProject = project) =>
    navigate(id, id ? defaultSection : "overview", "reviews", {project:selectedProject, attentionOnly}), [navigate, defaultSection, project, attentionOnly]);
  const setTab = useCallback((section: ReviewSection) => {
    if (route.id) navigate(route.id, section, "reviews", {project, attentionOnly});
  }, [route.id, navigate, project, attentionOnly]);
  const openInbox = (nextProject: string | null, needsAttention: boolean) =>
    navigate(null, "overview", "reviews", {project:nextProject, attentionOnly:needsAttention});
  const openSettings = () => navigate(null, "overview", "settings", {project, attentionOnly});
  const openAgentSettings = () => navigate(null, "overview", "settings", {project, attentionOnly}, "agent-settings");
  const openProjects = () => navigate(null, "overview", "projects", {project, attentionOnly});
  return {settingsPage: route.page === "settings", projectsPage: route.page === "projects", selectedId: route.id,
    tab: route.section, setSelectedId, setTab, openInbox, openSettings, openAgentSettings, openProjects,
    project, attentionOnly, canGoBack:route.canGoBack, canGoForward:route.canGoForward};
}
