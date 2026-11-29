import { useEffect, useRef } from "react";
import { Check, ChevronRight, Folder, MessageSquare } from "lucide-react";
import { FileStatusIcon } from "./ReviewIcons";
import type { FileDirectory } from "./changed-file-tree";
import type { DiffFile } from "./types";
import "./changed-file-tree.css";

interface Props {
  root: FileDirectory;
  testGroup?: { root: FileDirectory; count: number; expanded: boolean; onToggle: () => void };
  matches: DiffFile[];
  filtering: boolean;
  active?: DiffFile;
  isViewed: (file: DiffFile) => boolean;
  commentCount: (file: DiffFile) => number;
  onOpen: (file: DiffFile) => void;
  stats: (file: DiffFile) => { add: number; del: number };
}

export function ChangedFileTree({ root, testGroup, matches, filtering, active, isViewed, commentCount, onOpen, stats }: Props) {
  const current = useRef<HTMLButtonElement>(null);
  const folderChoices = useRef(new Map<string, boolean>());
  useEffect(() => {
    let folder = current.current?.closest("details");
    while (folder && !folder.classList.contains("tree-test-group")) {
      folder.open = true;
      if (folder.dataset.choice) folderChoices.current.set(folder.dataset.choice, true);
      folder = folder.parentElement?.closest("details");
    }
  }, [active?.key, filtering, testGroup?.expanded]);

  function fileRow(file: DiffFile) {
    const selected = file.key === active?.key;
    const { add, del } = stats(file);
    const count = commentCount(file);
    const commentLabel = `${count} ${count === 1 ? "comment" : "comments"}`;
    return <button key={file.key} ref={selected ? current : undefined}
      className={`file-item tree-file ${selected ? "selected" : ""}`}
      aria-current={selected ? "true" : undefined} title={file.path} onClick={() => onOpen(file)}>
      <span><strong>{filtering ? file.path : file.path.split("/").at(-1)}</strong></span>
      {count > 0 && <span className="tree-comment-count" title={commentLabel}>
        <MessageSquare size={12} aria-hidden="true" />
        <span aria-hidden="true">{count}</span><span className="sr-only">{commentLabel}</span>
      </span>}
      {isViewed(file) ? <Check size={14} className="added" aria-label="Viewed" /> : <FileStatusIcon status={file.status} />}
      <span className="tree-stats" aria-hidden="true"><span className="added">+{add}</span> <span className="deleted">−{del}</span></span>
      <span className="sr-only">{add} additions, {del} deletions</span>
    </button>;
  }

  function renderDirectory(node: FileDirectory, prefix: string, test = false) {
    return <>
      {Array.from(node.directories, ([name, child]) => {
        let label = name;
        while (!child.files.length && child.directories.size === 1) {
          const [segment, next] = [...child.directories][0];
          label += "/" + segment;
          child = next;
        }
        const path = prefix ? prefix + "/" + label : label;
        const choice = JSON.stringify([test, path]);
        return <details key={path} data-path={path} data-choice={choice} open={folderChoices.current.get(choice) ?? matches.length <= 60} className="tree-folder">
          <summary title={path} onClick={event => {
            const folder = event.currentTarget.parentElement as HTMLDetailsElement;
            folderChoices.current.set(choice, !folder.open);
          }}>
            <ChevronRight size={12} className="folder-chevron" />
            <Folder size={14} />
            <span>{label}</span>
          </summary>
          <div className="tree-children">{renderDirectory(child, path, test)}</div>
        </details>;
      })}
      {node.files.map(fileRow)}
    </>;
  }

  return <div className="changed-file-tree">
    {filtering ? matches.map(fileRow) : <>
      {renderDirectory(root, "")}
      {testGroup && testGroup.count > 0 && <details className="tree-folder tree-test-group" open={testGroup.expanded}>
        <summary aria-label="Tests" aria-expanded={testGroup.expanded} onClick={event => {
          event.preventDefault();
          testGroup.onToggle();
        }}>
          <ChevronRight size={12} className="folder-chevron" />
          <Folder size={14} /><span>Tests</span><span className="test-file-count">{testGroup.count}</span>
        </summary>
        <div className="tree-children">{renderDirectory(testGroup.root, "", true)}</div>
      </details>}
    </>}
  </div>;
}
