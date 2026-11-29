import { useId, useRef, useState, type FormEvent } from "react";
import { ChevronRight, FolderGit2, FolderOpen, LoaderCircle, Pin, Plus, Search, X } from "lucide-react";
import { request } from "./data-source";
import { ProjectIcon, projectPresets } from "./ProjectIcon";
import { projectEmoji, type ProjectIconChoice } from "./project-preferences";
import "./projects-page.css";

type Project = { id: string; name: string; repoPath?: string; reviewCount: number };
type Props = {
  projects: Project[];
  pinnedProjects: ReadonlySet<string>;
  icons: Record<string, ProjectIconChoice>;
  onOpen: (id: string) => void;
  onTogglePin: (id: string) => void;
  onIconChange: (id: string, choice: ProjectIconChoice | null) => void;
  onAdd?: (path: string) => Promise<void>;
  loading: boolean;
};

const emojis = [
  ["🚀", "Rocket"], ["🌐", "Globe"], ["🧪", "Test tube"], ["🎮", "Game controller"],
  ["🎨", "Palette"], ["📚", "Books"], ["⚡", "Lightning"], ["🌱", "Seedling"],
];

function AddProjectForm({ onAdd, onClose }: { onAdd: NonNullable<Props["onAdd"]>; onClose: () => void }) {
  const [path, setPath] = useState("");
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const busy = picking || saving;

  async function chooseFolder() {
    setPicking(true);
    setError("");
    try {
      const selected = await request<{ path: string | null }>("/folder-picker", "POST");
      if (selected.path) setPath(selected.path);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Enter the repository path.");
    } finally {
      setPicking(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !path.trim()) return;
    setSaving(true);
    setError("");
    try {
      await onAdd(path.trim());
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not add the project.");
      setSaving(false);
    }
  }

  return (
    <form id="add-project" className="project-add-form" aria-label="Add Project" onSubmit={submit}
      onKeyDown={event => {
        if (event.key !== "Escape" || busy) return;
        event.stopPropagation();
        onClose();
      }}>
      <label htmlFor="project-repository-path">Repository path</label>
      <div className="project-path-field">
        <input id="project-repository-path" value={path} onChange={event => { setPath(event.target.value); setError(""); }}
          autoFocus required readOnly={saving} spellCheck={false} />
        <button className="button" type="button" disabled={busy} onClick={() => void chooseFolder()}>
          <FolderOpen size={15} />{picking ? "Choosing…" : "Choose folder"}
        </button>
      </div>
      {error && <p role="alert" className="project-form-error">{error}</p>}
      <div className="project-form-actions">
        <button className="button" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button primary" type="submit" disabled={busy || !path.trim()}>
          {saving ? "Saving…" : "Save project"}
        </button>
      </div>
    </form>
  );
}

export function IconEditor({ label, current, onChange, onClose }: {
  label: string;
  current?: ProjectIconChoice;
  onChange: (choice: ProjectIconChoice | null) => void;
  onClose: () => void;
}) {
  const [emoji, setEmoji] = useState("");
  const [error, setError] = useState("");

  function saveEmoji(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = projectEmoji(emoji);
    if (value) onChange({ kind: "emoji", value });
    else setError("Enter one emoji.");
  }

  function choiceButton(label: string, choice: ProjectIconChoice | null) {
    const selected = choice ? current?.kind === choice.kind && current.value === choice.value : !current;
    return (
      <button key={label} type="button" className="icon-button project-icon-option" aria-label={label} title={label}
        aria-pressed={selected} onClick={() => onChange(choice)}>
        <ProjectIcon choice={choice ?? undefined} size={18} />
      </button>
    );
  }

  return (
    <div className="project-icon-editor" role="group" aria-label={label}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}>
      <div className="project-icon-options">
        {choiceButton("Default icon", null)}
        {projectPresets.filter(({ id }) => id !== "folder").map(({ id, label }) => choiceButton(label + " icon", { kind: "preset", value: id }))}
      </div>
      <div className="project-icon-options">
        {emojis.map(([value, label]) => choiceButton(label + " emoji", { kind: "emoji", value }))}
      </div>
      <form className="project-emoji-form" onSubmit={saveEmoji}>
        <input aria-label="Custom emoji" placeholder="Custom emoji" value={emoji} maxLength={32} spellCheck={false}
          onChange={event => { setEmoji(event.target.value); setError(""); }} />
        <button className="button small" type="submit" disabled={!emoji.trim()}>Use emoji</button>
      </form>
      {error && <p role="alert" className="project-form-error">{error}</p>}
    </div>
  );
}

function ProjectRow({ project, pinned, icon, editing, onEdit, onOpen, onTogglePin, onIconChange }: {
  project: Project;
  pinned: boolean;
  icon?: ProjectIconChoice;
  editing: boolean;
  onEdit: (open: boolean) => void;
  onOpen: Props["onOpen"];
  onTogglePin: Props["onTogglePin"];
  onIconChange: Props["onIconChange"];
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useId();
  const reviewCount = project.reviewCount + (project.reviewCount === 1 ? " review" : " reviews");
  function closeEditor() {
    onEdit(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <li className="project-entry">
      <div className="review-row project-row">
        <button ref={trigger} type="button" className="icon-button review-icon project-icon-trigger"
          title={"Change icon for " + project.name} aria-label={"Change icon for " + project.name}
          aria-expanded={editing} aria-controls={editing ? editor : undefined} onClick={() => onEdit(!editing)}>
          <ProjectIcon choice={icon} size={20} />
        </button>
        <button type="button" className="project-open" aria-label={"Open project " + project.name} aria-description={reviewCount}
          onClick={() => onOpen(project.id)}>
          <span className="review-row-content project-identity">
            <strong title={project.name}>{project.name}</strong>
            {project.repoPath && <span title={project.repoPath}>{project.repoPath}</span>}
          </span>
          <span className="project-review-count">{reviewCount}</span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
        <button type="button" className="icon-button project-pin-button" aria-label={"Pin project " + project.name}
          aria-pressed={pinned} title={(pinned ? "Unpin " : "Pin ") + project.name} onClick={() => onTogglePin(project.id)}>
          <Pin size={15} aria-hidden="true" />
        </button>
      </div>
      {editing && (
        <div id={editor}>
          <IconEditor label={"Icon for " + project.name} current={icon} onClose={closeEditor}
            onChange={choice => { onIconChange(project.id, choice); closeEditor(); }} />
        </div>
      )}
    </li>
  );
}

export function ProjectsPage({ projects, pinnedProjects, icons, onOpen, onTogglePin, onIconChange, onAdd, loading }: Props) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const term = query.trim().toLowerCase();
  const matches = projects.filter(project => `${project.name} ${project.repoPath ?? ""}`.toLowerCase().includes(term));
  const pinnedCount = matches.filter(project => pinnedProjects.has(project.id)).length;
  const ordered = matches.filter(project => !pinnedOnly || pinnedProjects.has(project.id))
    .sort((left, right) => Number(pinnedProjects.has(right.id)) - Number(pinnedProjects.has(left.id)));

  return (
    <main className="inbox-page projects-page" aria-labelledby="projects-heading">
      <header className="page-heading">
        <h1 id="projects-heading">Projects</h1>
        {onAdd && <button ref={addButton} type="button" className="button primary" aria-expanded={adding}
          aria-controls={adding ? "add-project" : undefined} disabled={adding} onClick={() => setAdding(true)}>
          <Plus size={15} aria-hidden="true" />Add Project
        </button>}
      </header>
      <div className="inbox-toolbar">
        <div className="segmented inbox-filters" role="group" aria-label="Project filter">
          <button type="button" aria-pressed={!pinnedOnly} onClick={() => setPinnedOnly(false)}>All <span>{matches.length}</span></button>
          <button type="button" aria-pressed={pinnedOnly} onClick={() => setPinnedOnly(true)}>Pinned <span>{pinnedCount}</span></button>
        </div>
        <label className="search">
          <Search size={15} aria-hidden="true" />
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a project…" aria-label="Find a project" />
          <kbd>/</kbd>
        </label>
      </div>
      {adding && onAdd && <AddProjectForm onAdd={async path => {
        await onAdd(path);
        setPinnedOnly(false);
        setQuery("");
      }} onClose={() => {
        setAdding(false);
        requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
      }} />}
      {ordered.length > 0 ? (
        <div className="review-list">
          <ul className="inbox-group projects-list" aria-label="Projects">
            {ordered.map(project => (
              <ProjectRow key={project.id} project={project} pinned={pinnedProjects.has(project.id)} icon={icons[project.id]}
                editing={editing === project.id} onEdit={open => setEditing(open ? project.id : null)}
                onOpen={onOpen} onTogglePin={onTogglePin} onIconChange={onIconChange} />
            ))}
          </ul>
        </div>
      ) : loading ? (
        <p className="loading-state" role="status"><LoaderCircle className="spin" size={15} />Loading projects…</p>
      ) : !adding && (
        <div className="empty-inbox">
          <div className="empty-art" aria-hidden="true"><FolderGit2 size={28} /></div>
          <h2>{term ? "No matching projects" : pinnedOnly ? "No pinned projects" : "No projects yet"}</h2>
        </div>
      )}
    </main>
  );
}
