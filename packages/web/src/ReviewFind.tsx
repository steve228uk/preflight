import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { DiffFile } from "./types";
import "./ReviewFind.css";

type Props = {
  files: readonly DiffFile[];
  onJump: (file: DiffFile, side: "old" | "new", line: number) => void;
  onClose: () => void;
  onClear: () => void;
};

function matchingLines(files: readonly DiffFile[], query: string) {
  const matches: { file: DiffFile; line: DiffFile["lines"][number] }[] = [];
  if (!query) return matches;
  const needle = query.toLowerCase();
  for (const file of files) {
    for (const [index, line] of file.lines.entries()) {
      // Unified context is indexed twice, once for each side of the same row.
      if (line.type === "context" && line.side === "old") {
        const next = file.lines[index + 1];
        if (next?.type === "context" && next.side === "new" && next.text === line.text) continue;
      }
      if (line.text.toLowerCase().includes(needle)) matches.push({ file, line });
    }
  }
  return matches;
}

export function ReviewFind({ files, onJump, onClear, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const matches = useMemo(() => matchingLines(files, query), [files, query]);
  const current = Math.min(index, matches.length - 1);
  const match = matches[current];
  const actions = useRef({ onJump, onClear, match });
  useEffect(() => {
    actions.current = { onJump, onClear, match };
  }, [onJump, onClear, match]);
  useEffect(() => {
    const { match: result, onJump: jump, onClear: clear } = actions.current;
    if (result) jump(result.file, result.line.side, result.line.line);
    else clear();
  }, [query, match?.file.key, match?.line.side, match?.line.line]);

  function move(direction: number) {
    if (matches.length) setIndex((current + direction + matches.length) % matches.length);
  }

  return (
    <div className="review-find" role="search" aria-label="Search changes" onKeyDown={event => {
      if (!event.nativeEvent.isComposing && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }}>
      <Search size={15} aria-hidden="true" />
      <input type="search" id="review-file-search" aria-label="Find in changes" placeholder="Find in changes" autoFocus
        value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && event.key === "Enter") {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }
        }} />
      <span className="review-find-count" role="status">{query && (match ? `${current + 1} of ${matches.length}` : "No matches")}</span>
      <button type="button" aria-label="Previous match" title="Previous match" onClick={() => move(-1)} disabled={matches.length < 2}><ChevronUp size={16} /></button>
      <button type="button" aria-label="Next match" title="Next match" onClick={() => move(1)} disabled={matches.length < 2}><ChevronDown size={16} /></button>
      <button type="button" aria-label="Close find" title="Close find" onClick={onClose}><X size={15} /></button>
    </div>
  );
}
