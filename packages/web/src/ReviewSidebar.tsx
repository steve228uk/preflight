import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownWideNarrow, ChevronDown, Folders, BellDot, PanelLeftClose,
  PanelLeftOpen, Pin, Settings, Plus, Search, Shapes, X,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { ReviewStatusIcon } from "./ReviewIcons";
import { inboxGroup, inboxGroups, projectLabel, reviewProject, needsMyReview } from "./review-utils";
import type { Review } from "./types";
import "./sidebar.css";
import { DesktopToolbar, type DesktopToolbarState } from "./DesktopToolbar";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { ProjectIcon } from "./ProjectIcon";
import { IconEditor } from "./ProjectsPage";
import type { useProjectPreferences } from "./project-preferences";

type Props = {
  desktopToolbar?: DesktopToolbarState;
  reviews: Review[];
  registeredProjects: { id: string; name: string; repoPath: string }[];
  projectPreferences: ReturnType<typeof useProjectPreferences>;
  project: string | null;
  selectedId: string | null;
  attentionOnly: boolean;
  hosted: boolean;
  onProject: (path: string | null) => void;
  projectsPage: boolean;
  onProjects: () => void;
  onAttention: () => void;
  onReview: (review: Review) => void;
  onNew: () => void;
  settingsPage: boolean;
  onSettings: () => void;
};

const collapseKey = "preflight.navigation-collapsed";
const attentionCollapseKey = "preflight.sidebar.attention-collapsed";
const drawerQuery = "(max-width: 1100px)";

function readPreference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch {}
}

type TooltipEvents = Pick<ButtonHTMLAttributes<HTMLButtonElement>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur" | "onKeyDown" | "aria-describedby">;
type PinEvents = ButtonHTMLAttributes<HTMLButtonElement> & { "data-drop"?: "before" | "after" };

function NavAction({ label, icon, onClick, active, count, tooltip }: {
  label: string; icon: ReactNode; onClick: () => void; active?: boolean;
  count?: number; tooltip?: TooltipEvents;
}) {
  return (
    <button {...tooltip} className="desk-nav-action" aria-label={label} title={tooltip ? undefined : label}
      aria-current={active ? "page" : undefined} onClick={onClick}>
      {icon}<span className="desk-label">{label}</span>
      {count !== undefined && <span className="desk-count">{count}</span>}
    </button>
  );
}

export function ReviewSidebar(props: Props) {
  const { reviews, project, selectedId, hosted } = props;
  const { pinnedProjects, togglePin, movePin, projectSort, setProjectSort, icons, setProjectIcon } = props.projectPreferences;
  const [collapsed, setCollapsed] = useState(() => readPreference(collapseKey) === "true");
  const [narrow, setNarrow] = useState(() => matchMedia(drawerQuery).matches);
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState("");
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [attentionCollapsed, setAttentionCollapsed] = useState(() => readPreference(attentionCollapseKey) === "true");
  const [projectExpansion, setProjectExpansion] = useState<Record<string, boolean>>({});
  const [railTooltip, setRailTooltip] = useState<{ id: string; title: string; left: number; top: number } | null>(null);
  const [editor, setEditor] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; placement: "before" | "after" } | null>(null);
  const [reorderNotice, setReorderNotice] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dragSource = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const iconEditorRef = useRef<HTMLDivElement>(null);
  const iconTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const media = matchMedia(drawerQuery);
    const resize = () => {
      dialogRef.current?.close();
      setDrawer(false);
      setNarrow(media.matches);
      setRailTooltip(null);
    };
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);

  useEffect(() => {
    if (drawer && narrow) dialogRef.current?.showModal();
  }, [drawer, narrow]);

  useEffect(() => {
    if (props.settingsPage) {
      dialogRef.current?.close();
      setDrawer(false);
      setRailTooltip(null);
    }
  }, [props.settingsPage]);

  const compact = narrow || collapsed;
  function expandSidebar() {
    setRailTooltip(null);
    if (narrow) setDrawer(true);
    else if (collapsed) {
      setCollapsed(false);
      writePreference(collapseKey, "false");
    }
  }
  function openSearch() {
    expandSidebar();
    requestAnimationFrame(() => searchRef.current?.focus());
  }
  useEffect(() => {
    if (editor) iconEditorRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [editor, compact, drawer]);

  function toggle() {
    setRailTooltip(null);
    setEditor(null);
    if (narrow) {
      if (drawer) dialogRef.current?.close();
      else setDrawer(true);
    } else {
      setCollapsed(!collapsed);
      writePreference(collapseKey, String(!collapsed));
    }
  }
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      const dialog = document.querySelector("dialog[open], [role=dialog]");
      if (dialog && !(drawer && dialog === dialogRef.current)) return;
      if (event.metaKey !== event.ctrlKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
        return;
      }
      if (!props.desktopToolbar || !event.metaKey) return;
      if (event.ctrlKey && event.key.toLowerCase() === "s") {
        event.preventDefault(); toggle();
      } else if (!event.ctrlKey && !drawer) {
        if (event.key === "[") {event.preventDefault(); if (props.desktopToolbar?.canGoBack) history.back();}
        if (event.key === "]") {event.preventDefault(); if (props.desktopToolbar?.canGoForward) history.forward();}
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [props.desktopToolbar, collapsed, narrow, drawer]);
  function navigate(action: () => void) {
    dialogRef.current?.close();
    setRailTooltip(null);
    setEditor(null);
    action();
  }
  function toggleAttention() {
    setAttentionCollapsed(!attentionCollapsed);
    writePreference(attentionCollapseKey, String(!attentionCollapsed));
  }
  const ordered = [...reviews].sort((a, b) =>
    (b.lastActivity ?? b.updatedAt).localeCompare(a.lastActivity ?? a.updatedAt));
  const registered = new Map(props.registeredProjects.map(entry => [entry.id, entry]));
  const nameOfProject = (id: string) => registered.get(id)?.name ?? projectLabel(id);
  const term = compact && !drawer ? "" : query.trim().toLowerCase();
  const filtered = ordered.filter(r => !term ||
    [r.title, r.branch, r.repoPath, reviewProject(r), nameOfProject(reviewProject(r))].join(" ").toLowerCase().includes(term));
  const byProject = new Map<string, Review[]>();
  for (const review of ordered) {
    const id = reviewProject(review);
    const group = byProject.get(id);
    if (group) group.push(review);
    else byProject.set(id, [review]);
  }
  for (const id of registered.keys()) if (!byProject.has(id)) byProject.set(id, []);
  const pinRanks = new Map([...pinnedProjects].map((id, index) => [id, index]));
  const projects = [...byProject].sort(([a], [b]) => {
    const pinOrder = (pinRanks.get(a) ?? pinRanks.size) - (pinRanks.get(b) ?? pinRanks.size);
    if (pinOrder || projectSort === "recent") return pinOrder;
    return nameOfProject(a).localeCompare(nameOfProject(b), undefined, { numeric: true, sensitivity: "base" }) || a.localeCompare(b);
  });
  const pinned = projects.filter(([id]) => pinnedProjects.has(id));
  const matchingReviews = new Set(filtered.map(review => review.id));
  const visibleProjects = term ? projects.flatMap(([id, items]): [string, Review[]][] => {
    const matches = items.filter(review => matchingReviews.has(review.id));
    return matches.length || [nameOfProject(id), id, registered.get(id)?.repoPath].join(" ").toLowerCase().includes(term)
      ? [[id, matches]] : [];
  }) : projects;
  const needsAttention = ordered.filter(needsMyReview);
  const attention = filtered.filter(review => (!project || reviewProject(review) === project) && needsMyReview(review));
  const attentionPreview = (showAllAttention || term) ? attention : attention.slice(0, 5);
  const selectedReview = reviews.find(review => review.id === selectedId);
  const activeProject = selectedReview ? reviewProject(selectedReview) : project;
  useEffect(() => {
    if (!selectedId || !activeProject) return;
    // Switching reviews should not remove rows above the current scroll position.
    setProjectExpansion(value => value[activeProject] !== undefined ? value : {...value, [activeProject]: true});
  }, [selectedId, activeProject]);

  function reviewLink(review: Review, showProject: boolean) {
    const group = inboxGroup(review);
    const status = inboxGroups.find(item => item.key === group)?.label;
    return (
      <button key={review.id} className={`desk-review-link state-${group}`}
        aria-current={review.id === selectedId ? "page" : undefined}
        title={`${review.title || review.branch} · ${reviewProject(review)} · ${status}`}
        onClick={() => navigate(() => props.onReview(review))}>
        <ReviewStatusIcon status={group} size={13} />
        <span><span className="desk-review-title">{review.title || review.branch}</span>
          {showProject && <small>{nameOfProject(reviewProject(review))}</small>}
          <span className="sr-only">, {status}</span>
        </span>
      </button>
    );
  }

  function showRailTooltip(button: HTMLButtonElement, id: string, title: string) {
    const bounds = button.getBoundingClientRect();
    setRailTooltip({ id, title, left: bounds.right + 9, top: bounds.top + bounds.height / 2 });
  }

  function tooltipEvents(id: string, title: string): TooltipEvents {
    return {
      "aria-describedby": railTooltip?.id === id ? "review-rail-tooltip" : undefined,
      onPointerEnter: event => {
        if (event.pointerType !== "touch") showRailTooltip(event.currentTarget, id, title);
      },
      onPointerLeave: () => setRailTooltip(null),
      onFocus: event => showRailTooltip(event.currentTarget, id, title),
      onBlur: () => setRailTooltip(null),
      onKeyDown: event => { if (event.key === "Escape") setRailTooltip(null); },
    };
  }

  function changeIcon(id: string, trigger?: HTMLButtonElement) {
    iconTrigger.current = trigger ?? null;
    setEditor(id);
  }

  function closeEditor() {
    setEditor(null);
    iconTrigger.current?.focus({ preventScroll: true });
  }

  function placePin(id: string, target: string, placement: "before" | "after") {
    movePin(id, target, placement);
    setReorderNotice(`${nameOfProject(id)} moved ${placement} ${nameOfProject(target)}`);
  }

  function pinEvents(id: string, tooltip?: TooltipEvents): PinEvents {
    const index = pinned.findIndex(([pin]) => pin === id);
    if (index < 0 || pinned.length < 2) return tooltip ?? {};
    return {
      ...tooltip,
      draggable: true,
      "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
      "data-drop": dropTarget?.id === id ? dropTarget.placement : undefined,
      onKeyDown: event => {
        tooltip?.onKeyDown?.(event);
        if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const before = event.key === "ArrowUp";
        const target = pinned[index + (before ? -1 : 1)]?.[0];
        if (!target) return;
        const button = event.currentTarget;
        placePin(id, target, before ? "before" : "after");
        requestAnimationFrame(() => button.focus({ preventScroll: true }));
      },
      onDragStart: event => {
        dragSource.current = id;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", "Preflight project");
        setRailTooltip(null);
      },
      onDragOver: event => {
        if (!dragSource.current || dragSource.current === id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const bounds = event.currentTarget.getBoundingClientRect();
        const placement = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
        if (dropTarget?.id !== id || dropTarget.placement !== placement) setDropTarget({ id, placement });
      },
      onDragLeave: event => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget(target => target?.id === id ? null : target);
      },
      onDrop: event => {
        const source = dragSource.current;
        if (source && source !== id) {
          event.preventDefault();
          const bounds = event.currentTarget.getBoundingClientRect();
          placePin(source, id, event.clientY < bounds.top + bounds.height / 2 ? "before" : "after");
        }
        dragSource.current = null;
        setDropTarget(null);
      },
      onDragEnd: () => {
        dragSource.current = null;
        setDropTarget(null);
      },
    };
  }

  function navigation(expanded: boolean, inDialog: boolean) {
    const showReviewList = Boolean(selectedId || term) || inDialog;
    const tooltip = (label: string) => expanded ? undefined : tooltipEvents(`action-${label}`, label);
    const activeInbox = !props.settingsPage && !props.projectsPage && !project && !selectedId;
    const toggleLabel = expanded ? (inDialog ? "Close review sidebar" : "Collapse review sidebar") : "Open review sidebar";
    return (
      <nav id={inDialog ? undefined : "review-navigation"} aria-label="Review workspace" className={`desk-nav ${expanded ? "is-expanded" : "is-compact"}`}
        onScroll={expanded ? undefined : () => setRailTooltip(null)}>
        {(!props.desktopToolbar || inDialog) && <header className="desk-nav-head">
          <button className="desk-home" aria-label="Preflight home" title="Preflight home"
            onClick={() => navigate(() => props.onProject(null))}>
            <BrandMark decorative /><strong className="desk-label">Preflight</strong>
          </button>
          <button className="desk-nav-icon" aria-label={toggleLabel} title={toggleLabel}
            aria-expanded={expanded || drawer} aria-controls={expanded || drawer ? "review-sidebar-content" : undefined}
            onClick={toggle}>
            {expanded ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={17} />}
          </button>
        </header>}
        <div className="desk-nav-shortcuts">
          {!expanded && <NavAction label="Search" tooltip={tooltip("Search")}
            icon={<Search size={17} />} onClick={openSearch} />}
          <NavAction label="Inbox" tooltip={tooltip("Inbox")} active={activeInbox && !props.attentionOnly} count={reviews.length}
            icon={<WorkspaceIcon name="inbox" size={17} />} onClick={() => navigate(() => props.onProject(null))} />
          <NavAction label="Needs my review" tooltip={tooltip("Needs my review")} active={activeInbox && props.attentionOnly}
            count={hosted ? undefined : needsAttention.length} icon={<BellDot className="attention-icon" size={17} />}
            onClick={() => navigate(props.onAttention)} />
          <NavAction label="Projects" tooltip={tooltip("Projects")} active={props.projectsPage} count={projects.length}
            icon={<Folders size={17} />} onClick={() => navigate(props.onProjects)} />
          {!props.desktopToolbar && <NavAction label={hosted ? "Connect workspace" : "New review"} icon={<Plus size={17} />}
            tooltip={tooltip(hosted ? "Connect workspace" : "New review")}
            onClick={() => navigate(props.onNew)} />}
        </div>
        {expanded ? (
          <div className="desk-library" id="review-sidebar-content">
            <div className="desk-search">
              <Search size={14} aria-hidden="true" />
              <input ref={searchRef} type="search" aria-label="Search sidebar reviews" placeholder="Search reviews and projects"
                value={query} onChange={event => setQuery(event.target.value)} />
              {query && <button aria-label="Clear sidebar search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X size={13} /></button>}
            </div>
            <div className="desk-library-scroll">
              {showReviewList && <section aria-label="Needs my review">
                <div className="desk-attention-head">
                  <h2>Review queue</h2>
                  <button className="desk-project-toggle" type="button" aria-expanded={!attentionCollapsed}
                    aria-controls="review-sidebar-attention" aria-label={attentionCollapsed ? "Expand needs my review" : "Collapse needs my review"}
                    title={attentionCollapsed ? "Expand needs my review" : "Collapse needs my review"} onClick={toggleAttention}>
                    <span className="desk-count">{attention.length}</span>
                    <ChevronDown size={12} className="desk-chevron" />
                  </button>
                </div>
                <div className="desk-attention" id="review-sidebar-attention" hidden={attentionCollapsed}>
                  {attention.length ? attentionPreview.map(review => reviewLink(review, true)) :
                    <p className="desk-empty">{term ? "No matching reviews" : "No saved reviews need attention"}</p>}
                  {attention.length > 5 && !term && <button className="desk-more"
                    aria-expanded={showAllAttention} onClick={() => setShowAllAttention(!showAllAttention)}>
                    {showAllAttention ? "Show fewer" : `Show ${attention.length - 5} more`}
                  </button>}
                </div>
              </section>}
              <section className="desk-projects" aria-label="Projects">
                <div className="desk-projects-heading">
                  <h2>Projects</h2>
                  <label className="desk-project-sort">
                    <ArrowDownWideNarrow size={13} aria-hidden="true" />
                    <select aria-label="Sort projects" value={projectSort}
                      onChange={event => setProjectSort(event.target.value === "name" ? "name" : "recent")}>
                      <option value="recent">Recent</option>
                      <option value="name">Name</option>
                    </select>
                  </label>
                </div>
                {visibleProjects.map(([path, items]) => {
                  const open = items.length > 0 && (!!term || (projectExpansion[path] ?? (showReviewList && (path === activeProject || byProject.size === 1))));
                  const title = nameOfProject(path);
                  const isPinned = pinnedProjects.has(path);
                  return (
                    <div key={path} className="desk-project">
                      <div className="desk-project-head">
                        <button {...pinEvents(path)} className="desk-project-link" title={registered.get(path)?.repoPath ?? path}
                          aria-current={!props.settingsPage && !props.projectsPage && project === path && !selectedId ? "page" : undefined}
                          onClick={() => navigate(() => props.onProject(path))}>
                          <ProjectIcon choice={icons[path]} size={15} /><span className="desk-project-title">{title}</span>
                        </button>
                        <button className="desk-project-icon-button" type="button" aria-expanded={editor === path}
                          aria-label={`Change icon for ${title}`} title={`Change icon for ${title}`}
                          onClick={event => editor === path ? closeEditor() : changeIcon(path, event.currentTarget)}>
                          <Shapes size={13} />
                        </button>
                        <button className="desk-project-pin" type="button" aria-pressed={isPinned}
                          aria-label={`Pin project ${title}`} title={`${isPinned ? "Unpin" : "Pin"} project ${title}`}
                          onClick={() => togglePin(path)}>
                          <Pin size={13} />
                        </button>
                        {items.length ? <button className="desk-project-toggle" aria-expanded={open}
                          aria-label={`${open ? "Collapse" : "Expand"} reviews for ${title}`} disabled={!!term}
                          onClick={() => setProjectExpansion(value => ({ ...value, [path]: !open }))}>
                          <span className="desk-count">{items.length}</span>
                          <ChevronDown size={12} className="desk-chevron" />
                        </button> : <span className="desk-project-empty-count desk-count">0</span>}
                      </div>
                      {editor === path && <div ref={iconEditorRef} className="desk-project-icon-editor">
                        <IconEditor label={`Icon for ${title}`} current={icons[path]} onClose={closeEditor}
                          onChange={choice => { setProjectIcon(path, choice); closeEditor(); }} />
                      </div>}
                      {open && <div className="desk-project-reviews">{items.map(review => reviewLink(review, false))}</div>}
                    </div>
                  );
                })}
                {!visibleProjects.length && <p className="desk-empty">{term ? "No matching projects" : "No projects yet"}</p>}
              </section>
            </div>
          </div>
        ) : pinned.length > 0 && <div className="desk-rail-projects">
          {pinned.map(([id]) => {
            const title = nameOfProject(id);
            return <button {...pinEvents(id, tooltipEvents(id, title))} key={id} className="desk-nav-action" type="button" aria-label={`Open ${title}`}
              aria-current={!props.settingsPage && !props.projectsPage && id === activeProject ? selectedId ? "location" : "page" : undefined}
              onContextMenu={event => {
                event.preventDefault();
                setQuery("");
                expandSidebar();
                changeIcon(id);
              }}
              onClick={() => navigate(() => props.onProject(id))}>
              <ProjectIcon choice={icons[id]} size={17} />
            </button>;
          })}
        </div>}
        <footer className="desk-nav-foot">
          <NavAction label="Settings" tooltip={tooltip("Settings")} icon={<Settings size={17} />}
            active={props.settingsPage} onClick={() => navigate(props.onSettings)} />
        </footer>
        <span role="status" className="sr-only">{reorderNotice}</span>
        {expanded && !inDialog && <PanelResizeHandle panel="navigation" />}
      </nav>
    );
  }
  return <>
    {props.desktopToolbar && <DesktopToolbar {...props.desktopToolbar} sidebarOpen={!compact || drawer}
      onSidebar={toggle} onNew={props.onNew} newLabel={hosted ? "Connect workspace" : "New review"} />}
    {navigation(!compact, false)}
    {compact && railTooltip && createPortal(
      <div className="desk-rail-tooltip" id="review-rail-tooltip" role="tooltip"
        style={{ left: railTooltip.left, top: railTooltip.top }}>{railTooltip.title}</div>,
      document.body,
    )}
    {narrow && drawer && (
      <dialog ref={dialogRef} className="desk-sidebar-dialog" role="dialog" aria-label="Review sidebar"
        onClose={() => setDrawer(false)}
        onClick={event => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}>
        {navigation(true, true)}
      </dialog>
    )}
  </>;
}
