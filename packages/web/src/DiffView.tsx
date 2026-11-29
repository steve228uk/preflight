import { Component, memo, useCallback, useMemo, useState, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { DiffLineAnnotation, FileDiff, FileDiffOptions, SelectedLineRange, GetHoveredLineResult, InteractionManagerBaseOptions } from "@pierre/diffs";
import { PatchDiff, WorkerPoolContext } from "@pierre/diffs/react";
import { LoaderCircle, MessageSquarePlus, Plus } from "lucide-react";
import { diffThemes, getDiffWorkerPool } from "./diff-rendering";
import "./diff-rendering.css";
import type { DiffFile, Thread } from "./types";
import { validAnchor, type Anchor } from "./review-utils";
export type { Anchor } from "./review-utils";
type AnnotationMeta = { thread: Thread } | { composer: true };
class DiffBoundary extends Component<
  { children: ReactNode; file: DiffFile },
  { error: boolean; patch: string }
> {
  state = { error: false, patch: this.props.file.diff };
  static getDerivedStateFromProps({ file }: { file: DiffFile }, state: { patch: string }) {
    return file.diff === state.patch ? null : { error: false, patch: file.diff };
  }
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <pre className="plain-patch">
        {this.props.file.diff || "No text diff is available for this file."}
      </pre>
    ) : (
      this.props.children
    );
  }
}
export const DiffView = memo(function DiffView({
  file,
  layout,
  theme,
  onSelect,
  threads,
  renderThread,
  composer,
  anchor,
  onRendered,
  findMatch,
  onFindMatch,
}: {
  file: DiffFile;
  layout: "split" | "unified";
  theme: "dark" | "light";
  onSelect?: (file: DiffFile, anchor: Anchor) => void;
  threads: Thread[];
  renderThread: (thread: Thread) => ReactNode;
  composer: ReactNode;
  anchor: Anchor | null;
  onRendered?: (element: HTMLElement) => void;
  findMatch?: Anchor;
  onFindMatch?: (row: HTMLElement) => void;
}) {
  const [narrow, setNarrow] = useState(
    matchMedia("(max-width: 480px)").matches,
  );
  const [renderedFileKey, setRenderedFileKey] = useState<string>();
  const loading = file.lines.length > 0 && file.key !== renderedFileKey;
  const renderer = useRef<FileDiff<AnnotationMeta> | null>(null);
  const selected = useMemo<SelectedLineRange | null>(() => anchor ? {
    start: anchor.line, end: anchor.endLine ?? anchor.line, side: anchor.side === "old" ? "deletions" : "additions",
  } : null, [anchor]);
  const paintSelection = useCallback((range: SelectedLineRange | null) => {
    renderer.current?.setSelectedLines(range, { activeLineSide: range?.side, notify: false });
  }, []);
  useLayoutEffect(() => { paintSelection(selected); }, [selected, paintSelection]);
  const diffHost = useRef<HTMLElement | null>(null);
  const highlightedMatch = useRef<{ row: HTMLElement; match: Anchor } | null>(null);
  const syncFindMatch = useCallback(() => {
    const root = diffHost.current?.shadowRoot;
    const splitSide = findMatch?.side === "old" ? "deletions" : "additions";
    const unifiedType = findMatch?.side === "old" ? '[data-line-type="change-deletion"]' : ':not([data-line-type="change-deletion"])';
    const row = findMatch && root?.querySelector<HTMLElement>(
      `[data-${splitSide}][data-code] [data-line="${findMatch.line}"], [data-unified][data-code] [data-line="${findMatch.line}"]${unifiedType}`,
    );
    if (highlightedMatch.current?.row === row && highlightedMatch.current?.match === findMatch) return;
    highlightedMatch.current?.row.removeAttribute("data-find-match");
    highlightedMatch.current = row && findMatch ? { row, match: findMatch } : null;
    if (row) {
      row.setAttribute("data-find-match", "");
      onFindMatch?.(row);
    }
  }, [findMatch, onFindMatch]);
  useLayoutEffect(syncFindMatch, [syncFindMatch]);
  const onPostRender = useCallback<NonNullable<FileDiffOptions<AnnotationMeta, undefined>["onPostRender"]>>((element, instance, phase) => {
    if (phase === "unmount") {
      if (renderer.current === instance) {
        renderer.current = null;
        diffHost.current = null;
      }
      return;
    }
    if (renderer.current !== instance) {
      renderer.current = instance;
      paintSelection(selected);
    }
    if (loading && element.shadowRoot?.querySelector("[data-line], [data-error-wrapper]")) setRenderedFileKey(file.key);
    diffHost.current = element;
    onRendered?.(element);
    syncFindMatch();
  }, [file.key, loading, onRendered, paintSelection, selected, syncFindMatch]);
  useEffect(() => {
    const media = matchMedia("(max-width: 480px)");
    const listener = () => setNarrow(media.matches);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);
  const annotations = useMemo<
    DiffLineAnnotation<AnnotationMeta>[]
  >(
    () => [
      ...threads
        .filter((thread) => !thread.subject || thread.subject === "line")
        .map((thread) => ({
          side:
            thread.side === "old"
              ? ("deletions" as const)
              : ("additions" as const),
          lineNumber: thread.endLine ?? thread.line,
          metadata: { thread },
        })),
      ...(anchor
        ? [
            {
              side:
                anchor.side === "old"
                  ? ("deletions" as const)
                  : ("additions" as const),
              lineNumber: anchor.endLine ?? anchor.line,
              metadata: { composer: true as const },
            },
          ]
        : []),
    ],
    [threads, anchor],
  );
  const select = useCallback((value: Anchor) => {
    if (validAnchor(file, value)) onSelect?.(file, value);
  }, [file, onSelect]);
  const onLineClick = useCallback<NonNullable<InteractionManagerBaseOptions<"diff">["onLineClick"]>>(({ lineNumber, annotationSide, numberColumn }) => {
    // The gutter already commits its full range on pointer release.
    if (numberColumn) return;
    select({ line: lineNumber, side: annotationSide === "deletions" ? "old" : "new" });
  }, [select]);
  const renderGutterUtility = useCallback((getLine: () => GetHoveredLineResult<"diff"> | undefined) => (
    <button type="button" className="diff-comment-plus" aria-label="Add inline comment" title="Add inline comment"
      onClick={event => {
        event.stopPropagation();
        const line = getLine();
        if (line) select({ line: line.lineNumber, side: line.side === "deletions" ? "old" : "new" });
      }}>
      <Plus size={14} aria-hidden="true" />
    </button>
  ), [select]);
  const showCommentPlus = !!onSelect && !anchor;
  const finishSelection = useCallback((range: SelectedLineRange | null) => {
    if (range && (!range.endSide || range.endSide === range.side)) {
      const start = Math.min(range.start, range.end);
      const end = Math.max(range.start, range.end);
      const next: Anchor = { line: start, side: range.side === "deletions" ? "old" : "new", ...(end > start && { endLine: end }) };
      if (validAnchor(file, next)) {
        onSelect?.(file, next);
        return;
      }
    }
    paintSelection(selected);
  }, [file, onSelect, paintSelection, selected]);
  if (!file.diff)
    return (
      <div className="empty-file">
        <MessageSquarePlus size={26} />
        <h3>No text preview</h3>
        <p>This file has no textual changes to display.</p>
      </div>
    );
  return (
    <DiffBoundary key={file.key} file={file}>
      <div className="diff-render-surface" aria-busy={loading} onPointerCancelCapture={() => paintSelection(selected)}>
        {loading && <div className="diff-render-loading" role="status"><LoaderCircle size={14} className="spin" aria-hidden="true"/>Loading diff…</div>}
        <WorkerPoolContext.Provider value={getDiffWorkerPool(file.path)}>
          <PatchDiff<AnnotationMeta>
            patch={file.diff}
            options={{
              diffStyle: narrow ? "unified" : layout,
              theme: diffThemes,
              themeType: theme,
              disableFileHeader: true,
              // The full separator uses inline-size containment on each code column.
              // In WKWebView, moving the comment gutter can then reset vertical scroll.
              hunkSeparators: window.__PREFLIGHT_DESKTOP__ ? "line-info-basic" : "line-info",
              overflow: "scroll",
              enableLineSelection: !!onSelect,
              enableGutterUtility: showCommentPlus,
              lineHoverHighlight: "both",
              onPostRender,
              onLineClick: onSelect ? onLineClick : undefined,
              onLineSelectionStart: onSelect ? paintSelection : undefined,
              onLineSelectionChange: onSelect ? paintSelection : undefined,
              onLineSelectionEnd: onSelect ? finishSelection : undefined,
              unsafeCSS: `
                :host { color-scheme: ${theme}; --diffs-bg: var(--canvas); --diffs-bg-context-override: var(--code-context); --diffs-font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; --diffs-font-size: 13px; --diffs-line-height: 22px; }
                :is([data-line], [data-column-number])[data-selected-line] {
                  --diffs-computed-selected-line-bg: color-mix(in srgb, var(--accent) 26%, var(--diffs-computed-diff-line-bg));
                }
                [data-column-number][data-selected-line] {
                  box-shadow: inset 3px 0 var(--accent);
                  color: var(--text);
                }
                [data-line][data-find-match] {
                  box-shadow: inset 3px 0 var(--accent);
                  background: color-mix(in srgb, var(--accent) 25%, var(--code-context));
                }
                @media (pointer: fine) {
                  :is([data-line], [data-column-number])[data-hovered] {
                    --diffs-computed-hovered-line-bg: color-mix(in lab, var(--diffs-computed-editor-active-line-bg) 88%, var(--diffs-hover-mix-target));
                  }
                }
              `,
            }}
            renderGutterUtility={showCommentPlus ? renderGutterUtility : undefined}
            lineAnnotations={annotations}
            renderAnnotation={(annotation) => (
              <div className="line-annotation">
                {"thread" in annotation.metadata
                  ? renderThread(annotation.metadata.thread)
                  : composer}
              </div>
            )}
          />
        </WorkerPoolContext.Provider>
      </div>
    </DiffBoundary>
  );
});
