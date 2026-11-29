import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Bell, Check, ChevronDown, ChevronRight, Folders, Inbox, Search, Settings } from "lucide-react";
import { ProjectIcon } from "./ProjectIcon";
import type { ProjectIconChoice } from "./project-preferences";

type Project = { id: string; name: string; reviewCount: number; repoPath?: string };
type Destination = { id: string; label: string; icon: ReactNode; open: () => void; detail?: string; path?: string; count?: number };

export function WorkspaceBreadcrumb({ location, projectId, reviewTitle, projects, icons, pinnedProjects, onInbox, onAttention, onProjects, onSettings, onProject }: {
  location: "inbox" | "attention" | "projects" | "settings";
  projectId: string | null;
  reviewTitle?: string;
  projects: Project[];
  icons: Record<string, ProjectIconChoice>;
  pinnedProjects: ReadonlySet<string>;
  onInbox: () => void;
  onAttention: () => void;
  onProjects: () => void;
  onSettings: () => void;
  onProject: (id: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const destinations: Destination[] = [
    {id:"inbox", label:"Inbox", icon:<Inbox />, open:onInbox},
    {id:"attention", label:"Needs my review", icon:<Bell />, open:onAttention},
    {id:"projects", label:"Projects", icon:<Folders />, open:onProjects},
    {id:"settings", label:"Settings", icon:<Settings />, open:onSettings},
  ];
  const projectItems = projects.map(project => ({
    id: project.id,
    label: project.name,
    detail: projects.some(other => other.id !== project.id && other.name === project.name) ? project.repoPath ?? project.id : undefined,
    path: project.repoPath ?? project.id,
    count: project.reviewCount,
    icon: <ProjectIcon choice={icons[project.id]} />,
    open: () => onProject(project.id),
  }));
  const current = projectItems.find(item => item.id === projectId) ?? destinations.find(item => item.id === location)!;
  const token = query.trim().toLowerCase();
  const matches = (item: Destination) => `${item.label} ${item.path ?? ""}`.toLowerCase().includes(token);
  const projectsById = new Map(projectItems.map(item => [item.id, item]));
  const pinned = [...pinnedProjects].map(id => projectsById.get(id)).filter((item): item is NonNullable<typeof item> => !!item);
  const groups = [
    {name:"Workspace", items:destinations.filter(matches)},
    {name:"Pinned projects", items:pinned.filter(matches)},
    {name:"Projects", items:projectItems.filter(item => !pinnedProjects.has(item.id) && matches(item))},
  ];

  useEffect(() => {
    setOpen(false);
  }, [location, projectId, reviewTitle]);

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [open]);

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }

  function onKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
    if (!open) return;
    if (event.key === "Enter" && event.target === search.current) {
      const first = event.currentTarget.querySelector<HTMLButtonElement>("[data-destination]");
      if (first) {
        event.preventDefault();
        first.click();
      }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-destination]")];
    const index = buttons.findIndex(button => button === event.target);
    const next = event.key === "ArrowDown" ? buttons[index + 1] ?? buttons[0] : buttons[index - 1] ?? buttons.at(-1);
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <div className="workspace-crumb" ref={root} onKeyDown={onKeys} onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
    }}>
      <nav className="workspace-crumb-path" aria-label="Workspace location">
        <button ref={trigger} type="button" className="workspace-crumb-trigger"
          aria-label="Switch project" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
          aria-description={current.label} aria-current={reviewTitle ? undefined : "page"}
          title={current.label} onClick={() => { setQuery(""); setOpen(!open); }}>
          {current.icon}<span>{current.label}</span><ChevronDown className="workspace-crumb-disclosure" />
        </button>
        {reviewTitle && <><ChevronRight className="workspace-crumb-divider" aria-hidden="true" />
          <span className="workspace-crumb-review" aria-current="page" title={reviewTitle}>{reviewTitle}</span></>}
      </nav>
      {open && <div id={id} role="dialog" aria-label="Switch project" className="workspace-switcher">
        <label className="workspace-switcher-search">
          <Search size={15} aria-hidden="true" />
          <input ref={search} type="search" aria-label="Find a destination" placeholder="Find a destination…" value={query}
            onChange={event => setQuery(event.target.value)} autoComplete="off" />
        </label>
        <div className="workspace-switcher-results">
          {groups.filter(group => group.items.length).map(group => <div key={group.name} role="group" aria-label={group.name}>
            <p className="workspace-switcher-heading" aria-hidden="true">{group.name}</p>
            {group.items.map(item => <button key={item.id} type="button" data-destination
              aria-current={item.id === current.id ? "location" : undefined} onClick={() => { item.open(); close(true); }}>
              {item.icon}
              <span className="workspace-switcher-label"><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}</span>
              {item.count !== undefined && <span className="workspace-switcher-count" aria-label={`${item.count} reviews`}>{item.count}</span>}
              {item.id === current.id && <Check className="workspace-switcher-check" aria-hidden="true" />}
            </button>)}
          </div>)}
          {!groups.some(group => group.items.length) && <p className="workspace-switcher-empty" role="status">No matching destinations</p>}
        </div>
      </div>}
    </div>
  );
}
