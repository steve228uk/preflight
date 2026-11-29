import { useEffect, useState } from "react";

export type ProjectIconChoice = { kind: "preset"; value: string } | { kind: "emoji"; value: string };
type ProjectSort = "recent" | "name";

export const projectPresets = [
  { id: "folder", label: "Folder" },
  { id: "code", label: "Code" },
  { id: "package", label: "Package" },
  { id: "globe", label: "Globe" },
  { id: "layers", label: "Layers" },
  { id: "book", label: "Book" },
  { id: "palette", label: "Palette" },
  { id: "phone", label: "Phone" },
  { id: "database", label: "Database" },
  { id: "terminal", label: "Terminal" },
  { id: "flask", label: "Flask" },
  { id: "rocket", label: "Rocket" },
] as const;

const pinsKey = "preflight.sidebar.pinned-projects";
const sortKey = "preflight.sidebar.project-sort";
const iconsKey = "preflight.sidebar.project-icons";

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch {}
}
function readJson(key: string): unknown {
  try { return JSON.parse(read(key) ?? "null"); } catch { return null; }
}

export function projectEmoji(value: string) {
  const emoji = value.trim();
  if (!emoji || emoji.length > 32 || !/(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3)/u.test(emoji)) return null;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return [...segmenter.segment(emoji)].length === 1 ? emoji : null;
}

function validChoice(choice: unknown): choice is ProjectIconChoice {
  if (!choice || typeof choice !== "object" || !("kind" in choice) ||
      !("value" in choice) || typeof choice.value !== "string") return false;
  const { kind, value } = choice;
  return kind === "preset" ? projectPresets.some(preset => preset.id === value) : kind === "emoji" && projectEmoji(value) === value;
}

export function useProjectPreferences() {
  const [pinnedProjects, setPins] = useState<ReadonlySet<string>>(() => {
    const stored = readJson(pinsKey);
    return new Set(Array.isArray(stored) ? stored.filter(value => typeof value === "string") : []);
  });
  const [projectSort, setProjectSort] = useState<ProjectSort>(() => read(sortKey) === "name" ? "name" : "recent");
  const [icons, setIcons] = useState<Record<string, ProjectIconChoice>>(() => {
    const stored = readJson(iconsKey);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, ProjectIconChoice] => validChoice(entry[1])));
  });

  useEffect(() => write(pinsKey, JSON.stringify([...pinnedProjects])), [pinnedProjects]);
  useEffect(() => write(sortKey, projectSort), [projectSort]);
  useEffect(() => write(iconsKey, JSON.stringify(icons)), [icons]);

  function togglePin(id: string) {
    setPins(pins => {
      const next = new Set(pins);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function movePin(id: string, target: string, placement: "before" | "after") {
    setPins(pins => {
      if (id === target || !pins.has(id) || !pins.has(target)) return pins;
      const order = [...pins].filter(pin => pin !== id);
      order.splice(order.indexOf(target) + Number(placement === "after"), 0, id);
      return new Set(order);
    });
  }
  function setProjectIcon(id: string, choice: ProjectIconChoice | null) {
    if (choice && !validChoice(choice)) return;
    setIcons(previous => {
      if (choice) return { ...previous, [id]: choice };
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }

  return { pinnedProjects, togglePin, movePin, projectSort, setProjectSort, icons, setProjectIcon };
}
