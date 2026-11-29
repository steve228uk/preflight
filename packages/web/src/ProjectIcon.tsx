import type { CSSProperties } from "react";
import { BookOpen, Code, Database, FlaskConical, FolderGit2, Globe2, Layers, Package, Palette, Rocket, Smartphone, Terminal } from "lucide-react";
import { projectPresets, type ProjectIconChoice } from "./project-preferences";
import "./project-icon.css";

export { projectPresets };

const presetIcons: Record<(typeof projectPresets)[number]["id"], typeof FolderGit2> = {
  folder: FolderGit2,
  code: Code,
  package: Package,
  globe: Globe2,
  layers: Layers,
  book: BookOpen,
  palette: Palette,
  phone: Smartphone,
  database: Database,
  terminal: Terminal,
  flask: FlaskConical,
  rocket: Rocket,
};

export function ProjectIcon({ choice, size = 16 }: { choice?: ProjectIconChoice | null; size?: number }) {
  if (choice?.kind === "emoji") {
    return <span className="project-emoji" aria-hidden="true" style={{ "--project-icon-size": `${size}px` } as CSSProperties}>{choice.value}</span>;
  }
  const preset = projectPresets.find(candidate => candidate.id === choice?.value);
  const Icon = preset ? presetIcons[preset.id] : FolderGit2;
  return <Icon size={size} aria-hidden="true" />;
}
