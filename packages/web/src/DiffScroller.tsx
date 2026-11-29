import { Component, createRef, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { DiffFile } from "./types";

type Props = {
  files: readonly DiffFile[];
  activeFileKey: string;
  testGroup?: { start: number; count: number; expanded: boolean; onToggle: () => void };
  onActiveFileChange: (key: string) => void;
  deferFiles: boolean;
  pinnedFileKeys: readonly string[];
  collapsedFileKeys: ReadonlySet<string>;
  onToggleFileCollapse: (key: string) => void;
  renderFile: (file: DiffFile) => ReactNode;
  renderState: readonly unknown[];
};

type ViewportAnchor = { section: HTMLElement; offset: number; scrollTop: number };
type UpdateSnapshot = { anchor?: ViewportAnchor; replacement?: Snapshot };

type Snapshot = {
  host: HTMLElement;
  minHeight: string;
  top: number;
  userMoved: boolean;
};

const estimatedBodyHeight = (file: DiffFile) => Math.max(64, file.lines.length * 22);

export class DiffScroller extends Component<Props, { revealed: Set<string> }> {
  state = { revealed: new Set<string>() };
  private root = createRef<HTMLDivElement>();
  private sections = new Map<string, HTMLElement>();
  private heights = new Map<string, number>();
  private visibility?: IntersectionObserver;
  private sizes?: ResizeObserver;
  private frame = 0;
  private jump?: { key: string; top: number };
  private queuedKey?: string;
  private mountingJump?: { key: string; body: HTMLElement; minHeight: string };
  private jumpTimer?: ReturnType<typeof setTimeout>;
  private pending?: Snapshot;
  private releaseTimer?: ReturnType<typeof setTimeout>;

  componentDidMount() {
    this.visibility = new IntersectionObserver(entries => {
      const keys: string[] = [];
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const key = (entry.target as HTMLElement).dataset.fileKey!;
        if (this.sections.get(key) !== entry.target) continue;
        this.visibility?.unobserve(entry.target);
        keys.push(key);
      }
      if (keys.length) this.setState(({ revealed }) => ({ revealed: new Set([...revealed, ...keys]) }));
    }, { root: this.root.current, rootMargin: "1200px 0px" });
    this.sizes = new ResizeObserver(entries => {
      for (const { target } of entries) {
        const body = target as HTMLElement;
        const key = body.parentElement?.dataset.fileKey;
        if (key && body.dataset.mounted === "true" && body.offsetHeight > 0) {
          this.heights.set(key, body.offsetHeight);
        }
      }
      // Keep an explicit navigation target while the new section takes shape.
      if (this.mountingJump) {
        this.alignJump(this.mountingJump.key);
      }
    });
    this.observeSections();
    if (this.sections.has(this.props.activeFileKey) && this.props.activeFileKey !== this.props.files[0]?.key) this.scrollToFile(this.props.activeFileKey);
  }

  private observeSections() {
    const root = this.root.current!;
    this.visibility?.disconnect();
    this.sizes?.disconnect();
    this.sections.clear();
    for (const child of Array.from(root.children) as HTMLElement[]) {
      const key = child.dataset.fileKey;
      if (key === undefined) continue;
      this.sections.set(key, child);
      if (this.props.collapsedFileKeys.has(key)) continue;
      if (this.props.deferFiles && !this.state.revealed.has(key)) this.visibility?.observe(child);
      this.sizes?.observe(child.lastElementChild!);
    }
  }

  scrollToFile = (key: string, waitForExpansion = false) => {
    this.markInput();
    const section = this.sections.get(key);
    const collapsed = this.props.collapsedFileKeys.has(key);
    if (!section || (waitForExpansion && collapsed)) {
      this.queuedKey = key;
      return;
    }
    this.queuedKey = undefined;
    if (collapsed) {
      this.alignJump(key);
      return;
    }
    if (this.props.deferFiles && !this.state.revealed.has(key)) {
      this.setState(({ revealed }) => ({ revealed: new Set([...revealed, key]) }));
    }
    const body = section.lastElementChild as HTMLElement;
    const file = this.props.files.find(file => file.key === key);
    if (file?.diff && !body.querySelector("diffs-container")?.shadowRoot?.querySelector("[data-line]")) {
      // WKWebView can clamp scrollTop before a newly mounted PatchDiff has drawn
      // its rows. Keep the destination scroll range alive across that interval.
      this.mountingJump = { key, body, minHeight: body.style.minHeight };
      body.style.minHeight = Math.max(body.offsetHeight, this.heights.get(key) ?? estimatedBodyHeight(file)) + "px";
      this.jumpTimer = setTimeout(() => this.releaseJump(true), 2000);
    }
    this.alignJump(key);
  };

  focus = () => this.root.current?.focus({ preventScroll: true });

  revealElement = (element: HTMLElement) => {
    const root = this.root.current;
    if (!root || !element.getClientRects().length) return;
    this.markInput();
    const target = element.getBoundingClientRect();
    root.scrollTop += target.top - root.getBoundingClientRect().top -
      Math.max(0, (root.clientHeight - target.height) / 2);
  };

  private alignJump(key: string) {
    const root = this.root.current;
    const section = this.sections.get(key);
    if (!root || !section) return;
    const delta = section.getBoundingClientRect().top - root.getBoundingClientRect().top;
    if (Math.abs(delta) > 1) root.scrollTop += delta;
    this.jump = { key, top: root.scrollTop };
  }

  private visibleSection() {
    const root = this.root.current;
    if (!root) return;
    const sections = root.getElementsByClassName("diff-file");
    if (!sections.length) return;
    const top = root.getBoundingClientRect().top + 1;
    let first = 0;
    let last = sections.length - 1;
    while (first < last) {
      const mid = Math.ceil((first + last) / 2);
      if (sections[mid].getBoundingClientRect().top <= top) first = mid;
      else last = mid - 1;
    }
    return sections[first] as HTMLElement;
  }

  private captureAnchor(): ViewportAnchor | undefined {
    const section = this.visibleSection();
    const root = this.root.current;
    if (section && root) return {
      section, offset: section.getBoundingClientRect().top - root.getBoundingClientRect().top, scrollTop: root.scrollTop,
    };
  }

  private restoreAnchor(anchor: ViewportAnchor) {
    const root = this.root.current;
    if (root && anchor.section.parentElement === root) {
      const delta = anchor.section.getBoundingClientRect().top - root.getBoundingClientRect().top - anchor.offset;
      if (Math.abs(delta) > 1) root.scrollTop += delta;
    }
  }

  private onScroll = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const root = this.root.current;
      if (!root || this.mountingJump || (this.jump && Math.abs(root.scrollTop - this.jump.top) <= 1)) return;
      this.jump = undefined;
      const atBottom = root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop <= 1;
      const section = atBottom ? this.sections.get(this.props.files.at(-1)?.key ?? "") : this.visibleSection();
      const key = section?.dataset.fileKey;
      if (key && key !== this.props.activeFileKey) this.props.onActiveFileChange(key);
    });
  };

  getSnapshotBeforeUpdate(previous: Readonly<Props>): UpdateSnapshot | null {
    if (previous.files === this.props.files && previous.renderState === this.props.renderState &&
        previous.collapsedFileKeys === this.props.collapsedFileKeys) return null;
    const anchor = this.captureAnchor();
    const key = anchor?.section.dataset.fileKey;
    if (anchor && key && this.props.collapsedFileKeys.has(key) && !previous.collapsedFileKeys.has(key)) {
      // When the visible body disappears, anchor to its header.
      anchor.offset = Math.max(0, anchor.offset);
      return { anchor };
    }
    return { anchor, replacement: this.freezePatch(previous) };
  }

  private freezePatch(previous: Readonly<Props>): Snapshot | undefined {
    const root = this.root.current;
    if (!root || root.scrollTop <= 0 || this.pending) return undefined;
    const section = this.visibleSection();
    const host = section?.querySelector<HTMLElement>("diffs-container");
    if (!section || !host) return undefined;
    const key = section.dataset.fileKey;
    const nextFile = previous.files !== this.props.files ? this.props.files.find(file => file.key === key) : undefined;
    const patchChanged = nextFile !== undefined && previous.files.find(file => file.key === key)?.diff !== nextFile.diff;
    if (!patchChanged && previous.renderState === this.props.renderState) return undefined;
    const snapshot = { host, minHeight: host.style.minHeight, top: root.scrollTop, userMoved: false };
    // WebKit clamps the outer scroll position if tokenization temporarily
    // removes rows. Hold the visible file's height during replacement.
    host.style.minHeight = host.offsetHeight + "px";
    if (patchChanged) {
      this.pending = snapshot;
      this.releaseTimer = setTimeout(this.releasePending, 2000);
    }
    return snapshot;
  }

  componentDidUpdate(previous: Readonly<Props>, _state: unknown, snapshot: UpdateSnapshot | null) {
    if (snapshot?.replacement && snapshot.replacement !== this.pending) this.release(snapshot.replacement);
    if (this.mountingJump && (!this.mountingJump.body.isConnected || this.props.collapsedFileKeys.has(this.mountingJump.key))) this.markInput();
    if (snapshot?.anchor) this.restoreAnchor(snapshot.anchor);
    const sectionsChanged = previous.files !== this.props.files &&
        (this.props.files.length !== this.sections.size ||
         this.props.files.some(file => this.sections.get(file.key)?.parentElement !== this.root.current));
    if (sectionsChanged || previous.deferFiles !== this.props.deferFiles ||
        previous.collapsedFileKeys !== this.props.collapsedFileKeys) {
      this.observeSections();
    }
    if (this.queuedKey && this.sections.has(this.queuedKey) && !this.props.collapsedFileKeys.has(this.queuedKey)) {
      this.scrollToFile(this.queuedKey);
    } else if (sectionsChanged && !this.queuedKey && this.sections.has(this.props.activeFileKey) && !this.sections.has(previous.activeFileKey)) {
      this.scrollToFile(this.props.activeFileKey);
    } else if (this.jump && snapshot?.anchor && Math.abs(snapshot.anchor.scrollTop - this.jump.top) <= 1) {
      this.alignJump(this.jump.key);
    }
  }

  diffRendered = (element: HTMLElement) => {
    if (this.mountingJump?.body.contains(element)) {
      clearTimeout(this.jumpTimer);
      this.jumpTimer = setTimeout(() => this.releaseJump(true), 32);
    }
    if (this.pending?.host !== element) return;
    clearTimeout(this.releaseTimer);
    this.releaseTimer = setTimeout(this.releasePending, 32);
  };

  private releasePending = () => {
    const snapshot = this.pending;
    this.pending = undefined;
    if (snapshot) this.release(snapshot);
  };

  private release(snapshot: Snapshot) {
    const root = this.root.current;
    const top = snapshot.userMoved ? root?.scrollTop ?? 0 : Math.max(root?.scrollTop ?? 0, snapshot.top);
    snapshot.host.style.minHeight = snapshot.minHeight;
    if (root?.contains(snapshot.host) && root.scrollTop < top) root.scrollTop = top;
  }

  private releaseJump(align: boolean) {
    clearTimeout(this.jumpTimer);
    const target = this.mountingJump;
    this.mountingJump = undefined;
    if (!target) return;
    target.body.style.minHeight = target.minHeight;
    if (align) this.alignJump(target.key);
  }

  private markInput = () => {
    this.releaseJump(false);
    this.jump = undefined;
    if (this.pending) this.pending.userMoved = true;
  };

  componentWillUnmount() {
    this.visibility?.disconnect();
    this.sizes?.disconnect();
    cancelAnimationFrame(this.frame);
    this.releaseJump(false);
    clearTimeout(this.releaseTimer);
    if (this.pending) this.pending.host.style.minHeight = this.pending.minHeight;
  }

  render() {
    const { files, activeFileKey, deferFiles, pinnedFileKeys, collapsedFileKeys, onToggleFileCollapse, renderFile } = this.props;
    const group = this.props.testGroup;
    const testHeading = group && group.count > 0 && <h2 key="tests-group-heading" className="diff-section-heading diff-tests-heading">
      <button type="button" aria-label="Tests" aria-expanded={group.expanded} onClick={group.onToggle}>
        {group.expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <span>Tests</span><span className="test-file-count">{group.count}</span>
      </button>
    </h2>;
    const sections = files.map(file => {
      const collapsed = collapsedFileKeys.has(file.key);
      const mounted = !collapsed && (!deferFiles || file.key === activeFileKey ||
        this.state.revealed.has(file.key) || pinnedFileKeys.includes(file.key));
      const bodyId = `diff-file-body-${file.key}`;
      return <section key={file.key} className="diff-file" data-diff-file={file.path} data-file-key={file.key}>
        <h2 className="diff-section-heading">
          <button type="button" aria-expanded={!collapsed} aria-controls={bodyId}
            aria-label={`${collapsed ? "Expand" : "Collapse"} ${file.path}`}
            onClick={() => onToggleFileCollapse(file.key)}>
            {collapsed ? <ChevronRight size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
            <span>{file.path}</span>
          </button>
        </h2>
        <div className="diff-file-body" id={bodyId} hidden={collapsed} data-mounted={mounted}
          style={mounted || collapsed ? undefined : { height: this.heights.get(file.key) ?? estimatedBodyHeight(file) }}>
          {mounted && renderFile(file)}
        </div>
      </section>;
    });
    if (group && testHeading) sections.splice(group.start, 0, testHeading);
    return <div className="diff-scroll" ref={this.root} onScroll={this.onScroll} tabIndex={0}
      role="region" aria-label="Changed file diffs"
      onFocusCapture={event => { if (event.target !== event.currentTarget) this.markInput(); }}
      onWheel={this.markInput} onPointerDown={this.markInput} onKeyDown={this.markInput}>
      {sections}
    </div>;
  }
}
