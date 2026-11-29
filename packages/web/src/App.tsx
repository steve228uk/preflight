import { ReviewFind } from "./ReviewFind";
import { DiscussionCode } from "./DiscussionCode";
import { MarkdownEditor } from "./MarkdownEditor";
import { SummaryMarkdown } from "./SummaryMarkdown";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  FileCode2,
  FolderGit2,
  GitBranch,
  LoaderCircle,
  MessageSquare,
  MessageSquarePlus,
  PanelLeftClose,
  Plus,
  Regex,
  Search,
  Send,
  Settings2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useReviewRoute } from "./use-review-route";
import type { ReviewSection } from "./review-route";
import { reviewSequence, useSuggestedReviewSequence } from "./use-review-sequence";
import { useInboxReviewQueue } from "./InboxReviewQueue";
import { ChangedFileTree } from "./ChangedFileTree";
import { commentBody } from "../../core/src/comment-revisions";
import { buildChangedFileTree, isTestPath } from "./changed-file-tree";
import { useFileFilter } from "./use-file-filter";
import "./file-filter.css";
import { localDataSource, type DataSource } from "./data-source";
import type {
  DiffFile,
  Review,
  ReviewDetail,
  ReviewCheck,
  Snapshot,
  SnapshotMetadata,
  Thread,
  Verdict,
  WorkspaceContext,
} from "./types";
import { DiffView, type Anchor } from "./DiffView";
import { warmDiffRendering } from "./diff-rendering";
import { DiffScroller } from "./DiffScroller";
import { request } from "./data-source";
import {
  NewReviewModal,
  ThreadCard,
  AgentPermissionsSettings,
  InboxPage,
  HelpModal,
  ReviewSettings,
} from "./components";
import { SyncPanel, PairingModal } from "./SyncPanel";
import { CommentLineLocation, DraftCommentComposer } from "./PrivateDiscussion";
import { HandoffButton } from "./HandoffPanel";
import { AgentChatPanel } from "./AgentChatPanel";
import type { HandoffIntent } from "./handoff";
import { ForgeStatusPanel } from "./ForgeStatusPanel";
import { ForgeFeedbackPanel } from "./ForgeFeedbackPanel";
import { PublicationPanel } from "./PublicationPanel";
import { SettingsPage } from "./SettingsPage";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { ReviewSummary } from "./ReviewSummary";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { ReviewSidebar } from "./ReviewSidebar";
import { WorkspaceBreadcrumb } from "./WorkspaceBreadcrumb";
import { ProjectsPage } from "./ProjectsPage";
import { useProjectPreferences } from "./project-preferences";
import { ReviewStatusIcon } from "./ReviewIcons";
import { ShortcutHint, useShortcutHints } from "./shortcut-hints";
import { inboxGroup, inboxGroups, needsMyReview, projectLabel, reviewProject, shortDate, viewedKey, threadLocation } from "./review-utils";
function stats(file: DiffFile) {
  return {
    add: file.lines.filter((l) => l.type === "add").length,
    del: file.lines.filter((l) => l.type === "delete").length,
  };
}
type RegisteredProject = {id: string; name: string; repoPath: string};
type ProjectEntry = {id: string; name: string; repoPath?: string; reviewCount: number};
type FileAnchor = Anchor & {fileKey: string; snapshotId: string};

function inlineDraftKey({ snapshotId, fileKey, side, line, endLine }: FileAnchor) {
  return JSON.stringify([snapshotId, fileKey, side, line, endLine ?? line]);
}
type DiffLayout = "split" | "unified";
const noFiles: DiffFile[] = [];
const noThreads: Thread[] = [];
function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || "null") ?? initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, setValue] as const;
}
export function App({
  source = localDataSource,
  context = { mode: "local", authenticated: true },
}: {
  source?: DataSource;
  context?: WorkspaceContext;
}) {
  useShortcutHints();
  const [reviews, setReviews] = useState<Review[]>([]),
    [detail, setDetail] = useState<ReviewDetail | null>(null),
    [fileKey, setFileKey] = useState<string | null>(null);
  const [defaultReviewSection, setDefaultReviewSection] = useStored<ReviewSection>("preflight.review-section", "overview");
  const {selectedId, tab, setSelectedId, setTab, settingsPage, projectsPage, openProjects, openSettings, openAgentSettings,
    project, attentionOnly, openInbox, canGoBack, canGoForward} = useReviewRoute(defaultReviewSection);
  const [defaultDiffLayout, setDefaultDiffLayout] = useStored<DiffLayout>("preflight.diff-layout", "split");
  const [reviewDiffLayouts, setReviewDiffLayouts] = useStored<Partial<Record<string, DiffLayout>>>("preflight.review-diff-layouts", {});
  const layout = (selectedId && reviewDiffLayouts[selectedId]) || defaultDiffLayout;
  const setLayout = (value: DiffLayout) => {
    if (!selectedId) return;
    setReviewDiffLayouts(current => ({ ...current, [selectedId]: value === defaultDiffLayout ? undefined : value }));
  };
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const discussionHeading = useRef<HTMLHeadingElement>(null);
  const [discussionRequested, setDiscussionRequested] = useState(false);
  const inboxScrollPositions = useRef(new Map<string, number>());
  const diffScroller = useRef<DiffScroller>(null);
  const [collapsedFileKeys, setCollapsedFileKeys] = useState(() => new Set<string>());
  const onDiffRendered = useCallback((element: HTMLElement) => diffScroller.current?.diffRendered(element), []);
  const projectPreferences = useProjectPreferences();
  const [registeredProjects, setRegisteredProjects] = useState<RegisteredProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(context.mode === "local");
  const [projectsError, setProjectsError] = useState("");
  const refreshProjects = useCallback(async () => {
    try {
      const items = await request<RegisteredProject[]>("/projects");
      setRegisteredProjects(current => [...items, ...current.filter(project => !items.some(item => item.id === project.id))]);
      setProjectsError("");
    } catch (err) {
      setProjectsError((err as Error).message);
    } finally {
      setProjectsLoading(false);
    }
  }, []);
  useEffect(() => {
    if (context.mode === "local") void refreshProjects();
  }, [context.mode, refreshProjects]);
  async function addProject(path: string) {
    const saved = await request<RegisteredProject>("/projects", "POST", {path});
    setRegisteredProjects(items => [...items.filter(item => item.id !== saved.id), saved]);
    setProjectsError("");
  }
  const desktop = window.__PREFLIGHT_DESKTOP__ === true;
  useEffect(() => {
    if (!desktop) return;
    window.addEventListener("preflight:native-settings", openSettings);
    return () => window.removeEventListener("preflight:native-settings", openSettings);
  }, [desktop, openSettings]);
  const [reviewOrder, setReviewOrder] = useStored<"saved-first" | "inbox">("preflight.review-order", "saved-first");
  const [defaultVerdict, setDefaultVerdict] = useStored<"comment" | "request_changes">("preflight.default-verdict", "comment");
  const suggested = useSuggestedReviewSequence(context.mode === "local" && reviewOrder === "saved-first" ? selectedId : null, reviews);
  const [inboxNavigation, setInboxNavigation] = useState<{ project: string | null; attentionOnly: boolean; ids: string[] }>();
  const [historySnapshots, setHistorySnapshots] = useState<SnapshotMetadata[]>([]),
    [historicSnapshot, setHistoricSnapshot] = useState<Snapshot | null>(null),
    [historicId, setHistoricId] = useState<string | null>(null),
    [check, setCheck] = useState<ReviewCheck | null>(null),
    [settings, setSettings] = useState(false);
  const [historyReload, setHistoryReload] = useState(0);
  const [listLoading, setListLoading] = useState(true),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [toast, setToast] = useState<string | null>(null),
    [newReview, setNewReview] = useState(false),
    [showHelp, setShowHelp] = useState(false),
    [inspector, setInspector] = useState(false),
    [anchor, setAnchor] = useState<FileAnchor | null>(null),
    [findOpen, setFindOpen] = useState(false),
    [findMatch, setFindMatch] = useState<FileAnchor | null>(null),
    [inlineDrafts, setInlineDrafts] = useState<Map<string, string>>(() => new Map()),
    [summary, setSummary] = useState(""),
    [note, setNote] = useState(""),
    [verdictOverride, setVerdict] = useState<Verdict>();
  const verdict = verdictOverride ?? defaultVerdict;
  const draftKey = anchor ? inlineDraftKey(anchor) : null;
  const comment = (draftKey && inlineDrafts.get(draftKey)) || "";
  const updateInlineDraft = (key: string, value: string, savedBody?: string) => {
    setInlineDrafts(drafts => {
      const previous = drafts.get(key) ?? "";
      if (previous === value || (savedBody !== undefined && previous !== savedBody)) return drafts;
      const next = new Map(drafts);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  };
  const [theme, setTheme] = useStored<"dark" | "light" | "system">(
      "preflight.theme",
      "system",
    ),
    [viewed, setViewed] = useStored<Record<string, boolean>>(
      "preflight.viewed",
      {},
    ),
    [systemDark, setSystemDark] = useState(
      matchMedia("(prefers-color-scheme: dark)").matches,
    );
  const [prepareReview, setPrepareReview] = useState<string | null>(null);
  const [agentPanel, setAgentPanel] = useState<{reviewId: string; snapshotId: string; task: HandoffIntent; key: number} | null>(null);
  const agentOpener = useRef<HTMLElement | null>(null);
  const openAgent = (task: HandoffIntent, opener: HTMLElement | null) => {
    if (!detail || !snapshot) return;
    agentOpener.current = opener;
    setInspector(false);
    setAgentPanel({reviewId: detail.id, snapshotId: snapshot.id, task, key: Date.now()});
  };
  const closeAgent = () => {
    setAgentPanel(null);
    requestAnimationFrame(() => {
      const target = agentOpener.current?.isConnected ? agentOpener.current : document.getElementById("ask-review-agent");
      target?.focus({preventScroll:true});
    });
  };
  const [sidebar, setSidebar] = useStored("preflight.files-visible", true);
  const [autoMarkViewed, setAutoMarkViewed] = useStored("preflight.mark-viewed-on-open", false);
  const [groupTestFiles, setGroupTestFiles] = useStored("preflight.group-test-files", false);
  const [testGroupExpanded, setTestGroupExpanded] = useState(false);
  const [groupByProject, setGroupByProject] = useStored("preflight.inbox.group-by-project", true);
  const [showBranchRelationships, setShowBranchRelationships] = useStored("preflight.inbox.branch-relationships", false);
  const inboxDisplay = { groupByProject, setGroupByProject, showBranchRelationships, setShowBranchRelationships };
  const inboxGroupsInView = useMemo(() => {
    const scoped = reviews.filter(review =>
      (!project || reviewProject(review) === project) && (!attentionOnly || needsMyReview(review)));
    return inboxGroups.map(group => scoped.filter(review => inboxGroup(review) === group.key));
  }, [reviews, project, attentionOnly]);
  const inboxQueue = useInboxReviewQueue({
    items: inboxGroupsInView[0], reviews, project, hosted: context.mode === "hosted", display: inboxDisplay,
  });
  const inboxOrder = [
    ...inboxQueue.sections.flatMap(section => section.rows.map(row => row.review)),
    ...inboxGroupsInView.slice(1).flat(),
  ];
  const followingInbox = inboxNavigation?.project === project && inboxNavigation.attentionOnly === attentionOnly &&
    !!selectedId && inboxNavigation.ids.includes(selectedId);
  const availableReviews = useMemo(() => new Map(reviews.map(review => [review.id, review])), [reviews]);
  const navigationOrder = (followingInbox ? inboxNavigation.ids.flatMap(id => {
    const review = availableReviews.get(id);
    return review ? [review] : [];
  }) : inboxOrder).filter(review => inboxGroup(review) !== "archived");
  const sequence = suggested.pending ? undefined : suggested.sequence ?? reviewSequence(selectedId, navigationOrder);
  // Keep the inbox order from the start of navigation as submitted reviews move between groups.
  const rememberInbox = (order: Review[]) => setInboxNavigation({
    project, attentionOnly, ids: order.filter(review => inboxGroup(review) !== "archived").map(review => review.id),
  });
  const navigateInSequence = (id: string) => {
    if (!suggested.sequence && !followingInbox) rememberInbox(navigationOrder);
    setSelectedId(id);
  };
  const [fileQuery, setFileQuery] = useState("");
  const [fileRegex, setFileRegex] = useState(false);
  const [fileComment, setFileComment] = useState<{
    fileKey: string;
    snapshotId: string;
  } | null>(null);
  const [fileCommentBody, setFileCommentBody] = useState("");
  const fileCommentInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (fileComment) fileCommentInput.current?.focus();
  }, [fileComment]);
  const [filesDrawer, setFilesDrawer] = useState(false);
  const [filesModal, setFilesModal] = useState(
    matchMedia("(max-width: 760px)").matches,
  );
  const filesElement = useRef<HTMLElement | null>(null);
  const filesTrigger = useRef<HTMLButtonElement | null>(null);
  const closeFiles = useCallback(() => {
    setFilesDrawer(false);
    requestAnimationFrame(() =>
      filesTrigger.current?.focus({ preventScroll: true }),
    );
  }, []);
  const FilesContainer = filesModal ? "dialog" : "aside";
  useEffect(() => {
    const media = matchMedia("(max-width: 760px)");
    const update = () => {
      setFilesModal(media.matches);
      setFilesDrawer(false);
    };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (
      !filesDrawer ||
      !filesModal ||
      tab !== "changes" ||
      !(filesElement.current instanceof HTMLDialogElement)
    )
      return;
    const dialog = filesElement.current;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (filesTrigger.current?.isConnected)
        filesTrigger.current.focus({ preventScroll: true });
    };
  }, [filesDrawer, filesModal, tab, detail?.id]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const threadElements = useRef(new Map<string, HTMLElement>());
  const pendingThreadFocus = useRef<string | null>(null);
  const inlineCommentField = useRef<HTMLTextAreaElement>(null);
  const inlineCommentSelection = useRef<{
    anchor: Anchor;
    start: number;
    end: number;
    direction: HTMLTextAreaElement["selectionDirection"];
  } | null>(null);
  const [notesModal, setNotesModal] = useState(
    matchMedia("(max-width: 1050px)").matches,
  );
  const notesElement = useRef<HTMLElement | null>(null);
  const notesTrigger = useRef<HTMLButtonElement | null>(null);
  const closeNotes = useCallback(() => {
    setInspector(false);
    requestAnimationFrame(() => {
      if (notesTrigger.current?.isConnected)
        notesTrigger.current.focus({ preventScroll: true });
    });
  }, []);
  const NotesContainer = notesModal ? "dialog" : "aside";
  useEffect(() => {
    const media = matchMedia("(max-width: 1050px)");
    const update = () => setNotesModal(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (
      !inspector ||
      !notesModal ||
      !(notesElement.current instanceof HTMLDialogElement)
    )
      return;
    const dialog = notesElement.current;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (notesTrigger.current?.isConnected)
        notesTrigger.current.focus({ preventScroll: true });
    };
  }, [inspector, notesModal, detail?.id]);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const requestVersion = useRef(0);
  const effectiveTheme =
    theme === "system" ? (systemDark ? "dark" : "light") : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
  }, [effectiveTheme]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const listener = () => setSystemDark(media.matches);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);
  const loadReview = useCallback(
    async (id: string) => {
      const version = ++requestVersion.current;
      const data = await source.getReview(id);
      if (version === requestVersion.current && selectedRef.current === id) {
        setDetail(current => current?.id === data.id && current.snapshot?.id === data.snapshot?.id
          ? { ...data, snapshot: current.snapshot }
          : data);
        setFileKey((current) =>
          data.snapshot?.files.some((f) => f.key === current) ? current : null,
        );
      }
    },
    [source],
  );
  const refresh = useCallback(async () => {
    const list = await source.listReviews();
    setReviews(list);
    if (selectedRef.current) {
      const id = selectedRef.current;
      try {
        const status = await source.check(id);
        if (selectedRef.current === id) setCheck(status);
      } finally {
        if (selectedRef.current === id) await loadReview(id);
      }
    }
  }, [source, loadReview]);
  useEffect(() => {
    let active = true;
    source
      .listReviews()
      .then((list) => {
        if (active) {
          setReviews(list);
          setError(null);
        }
      })
      .catch((err) => active && setError(err.message))
      .finally(() => active && setListLoading(false));
    return () => {
      active = false;
    };
  }, [source]);
  useEffect(() => {
    setActiveThreadId(null);
    setFileQuery("");
    setFileKey(null);
    setCollapsedFileKeys(new Set());
    setTestGroupExpanded(false);
    pendingThreadFocus.current = null;
    setDetail(null);
    setHistoricId(null);
    setHistoricSnapshot(null);
    setHistorySnapshots([]);
    setCheck(null);
    setAnchor(null);
    setFindOpen(false);
    setFindMatch(null);
    setInlineDrafts(new Map());
    setNote("");
    setVerdict(undefined);
    setFileComment(null);
    setAgentPanel(null);
    setSettings(false);
    setPermissionsOpen(false);
    setDiscussionRequested(false);
    if (selectedId) {
      setLoading(true);
      let active = true;
      loadReview(selectedId)
        .then(() => active && setError(null))
        .catch((err) => active && setError(err.message))
        .finally(() => active && setLoading(false));
      return () => { active = false; };
    }
    requestVersion.current++;
    setLoading(false);
  }, [selectedId, loadReview]);
  useEffect(() => {
    setSummary(detail?.summary || "");
  }, [detail?.id, detail?.summary]);
  const loadedReviewId = detail?.id;
  const snapshotRequests = useMemo(() => new Map<string, Promise<Snapshot>>(), [source, loadedReviewId]);
  const loadSavedSnapshot = useCallback((id: string) => {
    const pending = snapshotRequests.get(id);
    if (pending) return pending;
    if (!loadedReviewId) return Promise.reject(new Error("No review is open."));
    const request = source.getSnapshot(loadedReviewId, id).catch(error => {
      snapshotRequests.delete(id);
      throw error;
    });
    snapshotRequests.set(id, request);
    return request;
  }, [source, loadedReviewId, snapshotRequests]);
  const latestSnapshotId = detail?.snapshot?.id;
  useEffect(() => {
    if (!loadedReviewId || loadedReviewId !== selectedId) return;
    let active = true;
    source.snapshots(loadedReviewId)
      .then(snapshots => { if (active) setHistorySnapshots(snapshots); })
      .catch(() => { if (active) setError("Couldn’t load snapshot history."); });
    return () => { active = false; };
  }, [source, selectedId, loadedReviewId, latestSnapshotId, historyReload]);
  const loadedHistoricId = historicSnapshot?.id;
  useEffect(() => {
    if (!selectedId || loadedReviewId !== selectedId || !historicId || loadedHistoricId === historicId) return;
    let active = true;
    loadSavedSnapshot(historicId)
      .then(snapshot => { if (active) setHistoricSnapshot(snapshot); })
      .catch(() => {
        if (active) {
          setHistoricId(null);
          setError("Couldn’t open the earlier snapshot.");
        }
      });
    return () => { active = false; };
  }, [loadSavedSnapshot, selectedId, loadedReviewId, historicId, loadedHistoricId]);
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    let projectsChanged = false;
    const stop = source.subscribe(
      (event) => {
        if (typeof event === "object" && event && "type" in event && event.type === "review.deleted" &&
            "reviewId" in event && event.reviewId === selectedRef.current) {
          setSelectedId(null);
        }
        if (context.mode === "local" && typeof event === "object" && event && "type" in event && event.type === "project.added") {
          projectsChanged = true;
        }
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          if (projectsChanged) {
            projectsChanged = false;
            void refreshProjects();
          }
          void refresh().catch((err) => setError(err.message));
        }, 150);
      },
      () => {},
    );
    return () => {
      stop();
      clearTimeout(timeout);
    };
  }, [source, refresh, context.mode, refreshProjects, setSelectedId]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  const run = useCallback(async (task: () => Promise<unknown>, message?: string) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await task();
      await refresh();
      if (message) setToast(message);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [busy, refresh]);
  const deleteReview = async (id: string) => {
    if (busy || selectedRef.current !== id) return false;
    setBusy(true);
    setError(null);
    try {
      await source.deleteReview(id);
      setReviews(current => current.filter(review => review.id !== id));
      setPermissionsOpen(false);
      if (selectedRef.current === id) setSelectedId(null);
      setToast("Review deleted");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const openComparison = () => {
    setError(null);
    setPermissionsOpen(false);
    setSettings(true);
  };
  const snapshot = historicId
    ? (historicSnapshot?.id === historicId ? historicSnapshot : null)
    : detail?.snapshot;
  useEffect(() => {
    if (!discussionRequested || tab !== "overview" || !discussionHeading.current) return;
    discussionHeading.current.scrollIntoView({ block: "start" });
    discussionHeading.current.focus({ preventScroll: true });
    setDiscussionRequested(false);
  }, [discussionRequested, tab, snapshot?.id]);
  const agentVisible = !!agentPanel && agentPanel.reviewId === detail?.id && agentPanel.snapshotId === snapshot?.id;
  useEffect(() => {
    if (prepareReview && prepareReview === detail?.id && snapshot && context.mode === "local") {
      agentOpener.current = document.getElementById("ask-review-agent");
      setAgentPanel({reviewId: detail.id, snapshotId: snapshot.id, task: "walkthrough", key: Date.now()});
      setPrepareReview(null);
    }
  }, [prepareReview, detail?.id, snapshot?.id, context.mode]);
  const originPr = historicId && snapshot ? snapshot.source : detail?.source;
  const reviewStatus = detail?.source
    ? inboxGroup(reviews.find(review => review.id === detail.id) ?? detail)
    : (check?.status ?? detail?.status ?? "open");
  const readonly = !!historicId || detail?.status === "archived";
  const selectDiffAnchor = useCallback((target: DiffFile, value: Anchor) => {
    if (readonly || !snapshot?.id) return;
    setAnchor({ ...value, fileKey: target.key, snapshotId: snapshot.id });
  }, [readonly, snapshot?.id]);
  const nextReviewId = detail?.id === selectedId ? sequence?.next?.id : undefined;
  const files = snapshot?.files ?? noFiles;
  const allFilesCollapsed = files.length > 0 && files.every(target => collapsedFileKeys.has(target.key));
  const bulkCollapseLabel = allFilesCollapsed ? "Expand all" : "Collapse all";
  const projects = useMemo(() => {
    const entries = new Map<string, ProjectEntry>();
    for (const review of reviews) {
      const id = reviewProject(review);
      const existing = entries.get(id);
      if (existing) existing.reviewCount++;
      else entries.set(id, {id, name: projectLabel(id), reviewCount: 1,
        ...(context.mode === "local" && !review.source && {repoPath:review.repoPath})});
    }
    for (const item of registeredProjects) {
      entries.set(item.id, {...item, reviewCount:entries.get(item.id)?.reviewCount ?? 0});
    }
    return [...entries.values()];
  }, [reviews, registeredProjects, context.mode]);
  const tree = useMemo(() => buildChangedFileTree(files, groupTestFiles), [files, groupTestFiles]);
  const { matches: matchingFiles, error: fileFilterError, pending: fileFilterPending } = useFileFilter(tree.orderedFiles, fileQuery, fileRegex);
  const matchedDiffFiles = fileFilterError || fileFilterPending ? tree.orderedFiles : matchingFiles;
  const testCount = tree.testFileKeys.size;
  const hasTestGroup = testCount > 0 && !fileQuery;
  const diffFiles = useMemo(() => hasTestGroup && !testGroupExpanded
    ? matchedDiffFiles.filter(target => !tree.testFileKeys.has(target.key)) : matchedDiffFiles,
  [hasTestGroup, testGroupExpanded, matchedDiffFiles, tree.testFileKeys]);
  const toggleTestGroup = () => setTestGroupExpanded(current => !current);
  const file = diffFiles.find(target => target.key === fileKey) ?? diffFiles[0];
  const activeFilePath = file?.path;
  useEffect(() => {
    if (settingsPage || projectsPage || (selectedId && (tab !== "overview" || !activeFilePath))) return;
    const warm = () => warmDiffRendering(effectiveTheme, activeFilePath);
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(warm, { timeout: 800 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = setTimeout(warm, 50);
    return () => clearTimeout(timer);
  }, [settingsPage, projectsPage, selectedId, tab, activeFilePath, effectiveTheme]);
  const fileStats = useMemo(() => new Map(files.map(target => [target.key, stats(target)])), [files]);
  const deferFileDiffs = useMemo(() => files.length > 8 || files.reduce((total, target) => total + target.lines.length, 0) > 1200, [files]);
  const viewedKeys = useMemo(() => new Map(files.map(target => [target.key, viewedKey(detail?.id ?? "", target)])), [detail?.id, files]);
  const fileIndex = matchingFiles.findIndex((f) => f.key === file?.key),
    drafts =
      detail?.threads.filter(
        (t) => t.state === "draft" && t.snapshotId === detail.snapshot.id,
      ) ?? [],
    receipt = detail ? agentReceipt(detail) : null,
    openThreads = detail?.threads.filter((t) => !t.resolved) ?? [],
    viewedCount = files.filter(
      (f) => viewed[viewedKeys.get(f.key)!],
    ).length;
  const threadsByFile = useMemo(() => {
    const groups = new Map<string, Thread[]>();
    for (const thread of detail?.threads ?? noThreads) {
      if (!thread.fileKey || thread.snapshotId !== snapshot?.id) continue;
      const group = groups.get(thread.fileKey);
      if (group) group.push(thread);
      else groups.set(thread.fileKey, [thread]);
    }
    return groups;
  }, [detail?.threads, snapshot?.id]);
  const fileCommentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [fileKey, threads] of threadsByFile) {
      let count = 0;
      for (const thread of threads) {
        if (commentBody(thread) !== null) count++;
        for (const reply of thread.replies ?? []) if (commentBody(reply) !== null) count++;
      }
      counts.set(fileKey, count);
    }
    return counts;
  }, [threadsByFile]);
  const diffRenderState = useMemo(
    () => [anchor, threadsByFile, fileComment, layout, effectiveTheme],
    [anchor, threadsByFile, fileComment, layout, effectiveTheme],
  );
  const totals = useMemo(() => {
    let add = 0;
    let del = 0;
    for (const changes of fileStats.values()) {
      add += changes.add;
      del += changes.del;
    }
    return { add, del };
  }, [fileStats]);
  const expandFile = (key: string) => {
    setCollapsedFileKeys(current => {
      if (!current.has(key)) return current;
      const expanded = new Set(current);
      expanded.delete(key);
      return expanded;
    });
  };
  const toggleFileCollapse = (key: string) => {
    setCollapsedFileKeys(current => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };
  const selectFile = (key: string, jump = true) => {
    if (key && fileQuery && !diffFiles.some(target => target.key === key)) setFileQuery("");
    setFileKey(key);
    if (!key) return;
    if (tree.testFileKeys.has(key)) setTestGroupExpanded(true);
    expandFile(key);
    if (jump) diffScroller.current?.scrollToFile(key, true);
  };
  const canFindInReview = !!snapshot?.files.length && detail?.id === selectedId && !settingsPage && !projectsPage;
  const openReviewFind = useCallback(() => {
    if (!canFindInReview || document.querySelector('[aria-modal="true"]')) return false;
    setTab("changes");
    setFindOpen(true);
    const field = document.getElementById("review-file-search");
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
    return true;
  }, [canFindInReview, setTab]);
  useEffect(() => {
    const keyboardFind = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey &&
          event.key.toLowerCase() === "f" && openReviewFind()) event.preventDefault();
    };
    window.addEventListener("preflight:native-find", openReviewFind);
    window.addEventListener("keydown", keyboardFind);
    return () => {
      window.removeEventListener("preflight:native-find", openReviewFind);
      window.removeEventListener("keydown", keyboardFind);
    };
  }, [openReviewFind]);
  const revealFindMatch = useCallback((row: HTMLElement) => {
    requestAnimationFrame(() => {
      if (row.isConnected && row.hasAttribute("data-find-match")) diffScroller.current?.revealElement(row);
    });
  }, []);
  const markPreviousFileViewed = (nextFileKey: string) => {
    if (autoMarkViewed && file && file.key !== nextFileKey && detail) {
      const key = viewedKeys.get(file.key)!;
      // An explicit manual uncheck keeps this version on the reviewer's to-do list.
      setViewed(prev => prev[key] === undefined ? { ...prev, [key]: true } : prev);
    }
  };
  const openFile = (target: DiffFile) => {
    markPreviousFileViewed(target.key);
    selectFile(target.key);
  };
  const submitCurrentReview = (destination?: string) => {
    if (!detail?.snapshot || detail.id !== selectedId || readonly || busy) return;
    void run(
      async () => {
        await source.submit(
          detail.id,
          detail.snapshot.id,
          verdict,
          drafts.map((thread) => thread.id),
        );
        if (selectedRef.current !== detail.id) return;
        if (destination) navigateInSequence(destination);
        else if (!suggested.sequence && !followingInbox) rememberInbox(navigationOrder);
      },
      verdict === "approve"
        ? "Review approved"
        : verdict === "request_changes"
          ? "Changes requested"
          : "Review submitted",
    );
  };
  const focusThread = useCallback((id: string, node?: HTMLElement | null) => {
    const element = node ?? threadElements.current.get(id);
    if (element && pendingThreadFocus.current === id) {
      requestAnimationFrame(() => {
        if (pendingThreadFocus.current !== id || !element.isConnected || !element.getClientRects().length) return;
        if (element.closest(".diff-scroll")) diffScroller.current?.revealElement(element);
        else element.scrollIntoView({ block: "center", behavior: "auto" });
        element.focus({ preventScroll: true });
        pendingThreadFocus.current = null;
      });
    }
  }, []);
  const jumpToThread = (thread: Thread) => {
    if (!detail) return;
    pendingThreadFocus.current = thread.id;
    setActiveThreadId(thread.id);
    setHistoricId(thread.snapshotId === detail.snapshot.id ? null : thread.snapshotId);
    setTab(thread.subject === "review" ? "overview" : "changes");
    const sameSnapshot = thread.snapshotId === snapshot?.id;
    if (!sameSnapshot && thread.fileKey) {
      setFileQuery("");
      const target = historySnapshots.find(saved => saved.id === thread.snapshotId)?.files.find(file => file.key === thread.fileKey);
      if (groupTestFiles && (!target || isTestPath(target.path))) setTestGroupExpanded(true);
    }
    selectFile(thread.fileKey, sameSnapshot);
    focusThread(thread.id);
  };
  useEffect(() => {
    if (activeThreadId) focusThread(activeThreadId);
  }, [activeThreadId, file?.key, snapshot?.id, tab]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (
        event
          .composedPath()
          .some(
            (target) =>
              target instanceof Element &&
              target.matches('input,textarea,select,[contenteditable="true"],.markdown-editor'),
          )
      )
        return;
      if (document.querySelector('[role="dialog"]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        submitCurrentReview();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "?") {
        event.preventDefault();
        setShowHelp(true);
      }
      if (event.key === "/" && !selectedId) {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".search input")?.focus();
      }
      if ((event.key === "j" || event.key === "k") && tab === "changes" && matchingFiles.length) {
        event.preventDefault();
        const target = matchingFiles[fileIndex + (event.key === "j" ? 1 : -1)];
        if (target) openFile(target);
      }
      if ((event.key === "n" || event.key === "p") && detail?.threads.length) {
        event.preventDefault();
        const threads = detail.threads;
        const current = threads.findIndex(
          (thread) => thread.id === activeThreadId,
        );
        const next =
          current < 0
            ? event.key === "n"
              ? 0
              : threads.length - 1
            : (current + (event.key === "n" ? 1 : -1) + threads.length) %
              threads.length;
        const thread = threads[next];
        jumpToThread(thread);
      }
      if (event.key === "c" && file && snapshot && !readonly) {
        event.preventDefault();
        setTab("changes");
        const line =
          file.lines.find((row) => row.type === "add") ??
          file.lines.find((row) => row.type === "delete") ??
          file.lines[0];
        if (line) {
          expandFile(file.key);
          if (anchor?.fileKey !== file.key) selectDiffAnchor(file, { side: line.side, line: line.line });
        }
        requestAnimationFrame(() => inlineCommentField.current?.focus());
      }
      if (event.key === "v" && file && detail) {
        const key = viewedKeys.get(file.key)!;
        setViewed((prev) => ({ ...prev, [key]: !prev[key] }));
      }
      if (event.key === "Escape") {
        if (notesElement.current) closeNotes();
        setAnchor(null);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [
    matchingFiles,
    tab,
    autoMarkViewed,
    fileIndex,
    file,
    detail,
    setViewed,
    selectedId,
    activeThreadId,
    snapshot,
    readonly,
    anchor,
    busy,
    verdict,
    drafts,
    source,
    viewedKeys,
    diffFiles,
    fileQuery,
    historySnapshots,
    groupTestFiles,
  ]);
  const saveComment = () => {
    if (busy || !detail || !anchor || draftKey === null || !comment.trim()) return;
    void run(async () => {
      await source.comment(detail.id, {
        snapshotId: anchor.snapshotId,
        fileKey: anchor.fileKey,
        side: anchor.side,
        line: anchor.line,
        endLine: anchor.endLine,
        body: comment,
      });
      updateInlineDraft(draftKey, "", comment);
      setAnchor(current => current === anchor ? null : current);
    }, "Comment added to your draft");
  };
  const setInlineCommentField = useCallback((field: HTMLTextAreaElement | null) => {
    const previous = inlineCommentField.current;
    inlineCommentField.current = field;
    if (!field) {
      inlineCommentSelection.current = anchor && previous && document.activeElement === previous
        ? { anchor, start: previous.selectionStart, end: previous.selectionEnd, direction: previous.selectionDirection }
        : null;
      return;
    }
    const selection = inlineCommentSelection.current;
    inlineCommentSelection.current = null;
    if (!selection || selection.anchor !== anchor) return;
    // Wait for the replacement annotation slot to be laid out before restoring focus.
    requestAnimationFrame(() => {
      if (inlineCommentField.current !== field || document.activeElement !== document.body) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(selection.start, selection.end, selection.direction);
    });
  }, [anchor]);
  useEffect(() => {
    // Focus on selection only. Live annotation updates can remount the field
    // while the reviewer is reading a different part of the same file.
    if (anchor) inlineCommentField.current?.focus();
  }, [anchor]);
  const closeInlineComposer = (element: HTMLElement) => {
    setAnchor(null);
    element.closest<HTMLElement>(".diff-scroll")?.focus({ preventScroll: true });
  };
  const composer = (
    <form
      className="comment-composer"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        closeInlineComposer(event.currentTarget);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        saveComment();
      }}
    >
      <div className="composer-title">
        <span className="avatar">Y</span>
        <strong>Your comment</strong>
        <span className="pill">Draft</span>
        <button
          type="button"
          className="icon-button push-right"
          aria-label="Cancel comment"
          onClick={event => {
            if (draftKey !== null) updateInlineDraft(draftKey, "");
            closeInlineComposer(event.currentTarget);
          }}
        >
          <X size={15} />
        </button>
      </div>
      {anchor && <CommentLineLocation path={files.find(target => target.key === anchor.fileKey)?.path}
        line={anchor.line} endLine={anchor.endLine} side={anchor.side} />}
      <MarkdownEditor fieldRef={setInlineCommentField} label="Inline comment"
        placeholder="What should change, and why?" value={comment}
        onChange={value => { if (draftKey !== null) updateInlineDraft(draftKey, value); }} submitOnShortcut />
      <footer>
        <span>Only shared when you submit your review</span>
        <button
          className="button primary small"
          disabled={busy || !comment.trim()}
          data-shortcut="composer"
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          Add comment<ShortcutHint />
        </button>
      </footer>
    </form>
  );
  useEffect(() => {
    if (fileComment && fileComment.snapshotId !== snapshot?.id) {
      setFileComment(null);
      setToast(
        "The snapshot changed. Open a new file comment for the current snapshot.",
      );
    }
  }, [snapshot?.id, fileComment]);
  useEffect(() => {
    if (anchor && anchor.snapshotId !== snapshot?.id) {
      setAnchor(null);
      setToast(
        "The snapshot changed. Select a line in the current diff to comment.",
      );
    }
  }, [snapshot?.id, anchor]);
  useEffect(() => {
    if (!selectedId || loadedReviewId !== selectedId) return;
    let cancelled = false;
    const inspect = async () => {
      try {
        const status = await source.check(selectedId);
        if (!cancelled) {
          setCheck(status);
          if (status.snapshotId !== latestSnapshotId)
            await loadReview(selectedId);
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    };
    void inspect();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void inspect();
    }, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedId, source, loadedReviewId, latestSnapshotId, loadReview]);
  const renderThread = useCallback((thread: Thread, lineFilePath?: string, isJumpTarget = true) => (
    <ThreadCard
      key={thread.id}
      thread={thread}
      lineFilePath={lineFilePath}
      onElement={isJumpTarget ? (node) => {
        if (node) {
          threadElements.current.set(thread.id, node);
          focusThread(thread.id, node);
        } else threadElements.current.delete(thread.id);
      } : undefined}
      busy={busy || readonly}
      actorName={context.mode === "hosted" ? context.user?.name : detail?.owner}
      showCommentHistory
      onEditComment={readonly ? undefined : (body, replyId) => run(
        () => source.editComment(thread.reviewId, thread.id, body, replyId), "Comment updated",
      )}
      onDeleteComment={readonly ? undefined : (replyId) => run(
        () => source.deleteComment(thread.reviewId, thread.id, replyId), "Comment deleted",
      )}
      onReply={(body, parentReplyId) =>
        run(() => source.reply(thread.id, body, parentReplyId), "Reply added")
      }
      onReaction={(input) => {
        void run(() => source.reaction(thread.id, input));
      }}
      onResolve={() =>
        run(
          () => source.resolve(thread.id, !thread.resolved),
          thread.resolved ? "Thread reopened" : "Thread resolved",
        )
      }
    />
  ), [busy, readonly, context.mode, context.user?.name, detail?.owner, focusThread, run, source]);
  const renderInlineThread = useCallback((thread: Thread) =>
    renderThread(thread, files.find(target => target.key === thread.fileKey)?.path), [renderThread, files]);
  const renderFileDiff = (target: DiffFile) => {
    const threads = threadsByFile.get(target.key) ?? noThreads;
    const fileThreads = threads.filter(thread => thread.subject === "file");
    const fileAnchor = anchor?.fileKey === target.key && anchor.snapshotId === snapshot?.id ? anchor : null;
    return <>
      {detail && fileComment?.fileKey === target.key && fileComment.snapshotId === snapshot?.id && !readonly && (
        <DraftCommentComposer
          key={`${fileComment.snapshotId}:${target.key}`}
          label="File comment"
          busy={busy}
          draft={{ body: fileCommentBody, onChange: setFileCommentBody }}
          inputRef={fileCommentInput}
          onCancel={() => setFileComment(null)}
          onSave={body => run(() => source.comment(detail.id, {
            subject: "file",
            snapshotId: fileComment.snapshotId,
            fileKey: target.key,
            side: "new",
            line: 0,
            body,
          }), "Comment added to your draft")}
        />
      )}
      {fileThreads.length > 0 && (
        <section className="file-discussion" aria-label="File discussion">
          <h3>Whole file discussion</h3>
          {fileThreads.map(thread => renderThread(thread))}
        </section>
      )}
      <DiffView file={target} layout={layout} theme={effectiveTheme}
        threads={threads} anchor={fileAnchor} composer={fileAnchor ? composer : null} renderThread={renderInlineThread}
        onSelect={readonly ? undefined : selectDiffAnchor} onRendered={onDiffRendered}
        findMatch={findOpen && findMatch?.fileKey === target.key && findMatch.snapshotId === snapshot?.id ? findMatch : undefined}
        onFindMatch={revealFindMatch} />
    </>;
  };
  const projectPicker = !desktop && (
    <div className="project-picker">
      <FolderGit2 size={16} />
      <select
        aria-label="Project"
        value={settingsPage ? "__settings__" : projectsPage ? "__projects__" : detail ? reviewProject(detail) : (project ?? "")}
        onChange={(event) => {
          openInbox(event.target.value || null, attentionOnly);
        }}
      >
        {settingsPage && <option value="__settings__" disabled>Settings</option>}
        {projectsPage && <option value="__projects__" disabled>Projects</option>}
        <option value="">All reviews</option>
        {projects.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <ChevronDown size={13} />
    </div>
  );
  const selectedReview = detail?.id === selectedId ? detail : reviews.find(review => review.id === selectedId);
  const breadcrumb = desktop && <WorkspaceBreadcrumb
    location={settingsPage ? "settings" : projectsPage ? "projects" : attentionOnly ? "attention" : "inbox"}
    projectId={settingsPage || projectsPage ? null : selectedReview ? reviewProject(selectedReview) : project}
    reviewTitle={selectedId ? selectedReview?.title || selectedReview?.branch || "Review" : undefined}
    projects={projects} icons={projectPreferences.icons} pinnedProjects={projectPreferences.pinnedProjects}
    onInbox={() => openInbox(null, false)} onAttention={() => openInbox(null, true)}
    onProjects={openProjects} onSettings={openSettings} onProject={id => openInbox(id, false)} />;
  return (
    <div className={desktop ? "app-shell desktop-shell" : "app-shell"} onDragStartCapture={desktop ? event => {
      if (event.nativeEvent.composedPath().some(target =>
        target instanceof Element && target.matches('input, textarea, [contenteditable]:not([contenteditable="false"])'))) {
        event.preventDefault();
      }
    } : undefined}>
      <ReviewSidebar
        projectPreferences={projectPreferences} registeredProjects={registeredProjects}
        projectsPage={projectsPage} onProjects={openProjects}
        desktopToolbar={desktop ? {canGoBack, canGoForward, breadcrumb} : undefined}
        reviews={reviews}
        project={project}
        selectedId={selectedId}
        attentionOnly={attentionOnly}
        hosted={context.mode === "hosted"}
        onProject={path => openInbox(path, false)}
        onAttention={() => openInbox(null, true)}
        onReview={review => {
          setInboxNavigation(undefined);
          setSelectedId(review.id, project ? reviewProject(review) : null);
        }}
        onNew={() => setNewReview(true)}
        settingsPage={settingsPage}
        onSettings={openSettings}
      />
      <div className="workspace">
        {!desktop && !settingsPage && <header className="topbar">
          <div className="breadcrumbs">
            {projectPicker}
          </div>
        </header>}
        {error && (
          <div className="error-banner" role="alert">
            <TriangleAlert size={16} />
            <span>{error}</span>
            <button onClick={() => {
              setHistoryReload(current => current + 1);
              void run(refresh);
            }} className="text-button">
              Retry
            </button>
            <button
              aria-label="Dismiss error"
              className="icon-button"
              onClick={() => setError(null)}
            >
              <X size={15} />
            </button>
          </div>
        )}
        {settingsPage ? (
          <SettingsPage context={context} theme={theme} onTheme={setTheme}
            onReviewRequests={() => openInbox(null,true)}
            onShowShortcuts={() => setShowHelp(true)}
            defaultReviewSection={defaultReviewSection} onDefaultReviewSection={setDefaultReviewSection}
            defaultDiffLayout={defaultDiffLayout} onDefaultDiffLayout={setDefaultDiffLayout}
            reviewOrder={reviewOrder} onReviewOrder={setReviewOrder}
            defaultVerdict={defaultVerdict} onDefaultVerdict={setDefaultVerdict}
            groupTestFiles={groupTestFiles} onGroupTestFiles={setGroupTestFiles}
            autoMarkViewed={autoMarkViewed} onAutoMarkViewed={setAutoMarkViewed} />
        ) : projectsPage ? (
          <>
            {projectsError && <p className="error-banner" role="alert">{projectsError}</p>}
            <ProjectsPage projects={projects} pinnedProjects={projectPreferences.pinnedProjects}
              icons={projectPreferences.icons} onOpen={path => openInbox(path, false)}
              onTogglePin={projectPreferences.togglePin} onIconChange={projectPreferences.setProjectIcon}
              onAdd={context.mode === "local" ? addProject : undefined} loading={projectsLoading || listLoading} />
          </>
        ) : !selectedId ? (
          <InboxPage hideNew={desktop}
            scrollPositions={inboxScrollPositions.current}
            display={inboxDisplay} queue={inboxQueue}
            projectIcons={projectPreferences.icons}
            ownerId={context.user?.id}
            reviews={reviews}
            project={project}
            loading={listLoading}
            onNew={() => setNewReview(true)}
            onSelect={(id, order) => {
              rememberInbox(order);
              setSelectedId(id);
            }}
            onImport={review => {
              setInboxNavigation(undefined);
              setReviews(items => [...items.filter(item => item.id !== review.id), review]);
              setPrepareReview(review.id);
              setSelectedId(review.id);
            }}
            attentionOnly={attentionOnly}
            onAttentionChange={value => openInbox(project,value)}
            hosted={context.mode === "hosted"}
          />
        ) : loading && !detail ? (
          <main className="loading-state" role="status">
            <LoaderCircle className="spin" aria-hidden="true" />
            {tab === "changes" ? "Loading changed files…" : "Opening review…"}
          </main>
        ) : detail && detail.snapshot ? (
          <>
            <section className="review-heading">
              <div className="review-heading-main">
                <div>
                  <div className="review-title-line">
                    <span
                      className={`status-pill status-${reviewStatus}`}
                    >
                      <ReviewStatusIcon
                        status={reviewStatus}
                      />
                      {detail.source ? inboxGroups.find(group => group.key === reviewStatus)?.label : statusLabel(reviewStatus)}
                    </span>
                    <span className="mobile-review-scope">
                      {originPr ? `PR #${originPr.number}` : detail.scope === "working" ? "Working changes" : "Committed"}
                    </span>
                  </div>
                  <h1>{detail.title || detail.branch}</h1>
                  <div className="branch-line">
                    <GitBranch size={14} />
                    {originPr ? <code title={originPr.source.commit}>{originPr.source.branch}</code> : detail.title && detail.title !== detail.branch && <code>{detail.branch}</code>}
                    <span className="branch-target-label">into</span>
                    {originPr ? <>
                      <code title={originPr.destination.commit}>{originPr.destination.branch}</code>
                      <a className="bitbucket-pr-link" href={originPr.url} target="_blank" rel="noopener noreferrer">Bitbucket #{originPr.number}</a>
                    </> : <><button
                      className="base-picker"
                      title={
                        context.mode === "hosted"
                          ? "Comparison is set by the local workspace"
                          : "Change base and scope"
                      }
                      disabled={context.mode === "hosted"}
                      onClick={openComparison}
                    >
                      <code>{detail.baseRef}</code>
                      <ChevronDown size={10} />
                    </button>
                    <button
                      className="scope-tag"
                      disabled={context.mode === "hosted"}
                      onClick={openComparison}
                    >
                      {detail.scope === "working"
                        ? "Working changes"
                        : "Committed changes"}
                      <ChevronDown size={10} />
                    </button></>}
                  </div>
                </div>
              </div>
              <div className="review-heading-actions">
                {context.mode === "local" ? <button id="ask-review-agent" className="button small handoff-trigger"
                  disabled={!snapshot}
                  aria-controls="review-agent" aria-expanded={agentVisible}
                  onClick={event => agentVisible ? closeAgent() : openAgent(originPr && !readonly ? "walkthrough" : "chat", event.currentTarget)}>
                  <WorkspaceIcon name="ask-agent" size={16} /> Ask agent
                </button> : snapshot && <HandoffButton
                  review={{ ...detail, snapshot }}
                  mode={context.mode}
                  initialIntent={originPr && !readonly ? "walkthrough" : "review"}
                  prepare={prepareReview === detail.id}
                  onPrepared={() => setPrepareReview(null)}
                />}
                <button
                  className="button small"
                  disabled={busy || detail.status === "archived"}
                  onClick={() =>
                    void run(async () => {
                      await source.capture(detail.id);
                      setHistoricId(null);
                      setCheck(await source.check(detail.id));
                    }, "Snapshot refreshed")
                  }
                >
                  <WorkspaceIcon name="refresh-snapshot" size={16} className={busy ? "spin" : ""} />
                  {context.mode === "hosted"
                    ? "Reload saved review"
                    : originPr ? "Refresh from Bitbucket" : "Refresh snapshot"}
                </button>
                <button
                  ref={filesTrigger}
                  className={`button small panel-toggle ${(filesModal ? filesDrawer : sidebar) && tab === "changes" ? "selected" : ""}`}
                  aria-label="Files"
                  title="Toggle file list"
                  aria-expanded={
                    tab === "changes" && (filesModal ? filesDrawer : sidebar)
                  }
                  aria-controls="review-files"
                  onClick={() => {
                    setTab("changes");
                    if (filesModal)
                      filesDrawer ? closeFiles() : setFilesDrawer(true);
                    else setSidebar(tab === "changes" ? !sidebar : true);
                  }}
                >
                  <WorkspaceIcon name="files" size={16} />
                  Files
                </button>
                <button
                  className={`button small panel-toggle ${inspector ? "selected" : ""}`}
                  ref={notesTrigger}
                  aria-expanded={inspector}
                  aria-controls="review-notes"
                  aria-label="Review notes and discussion"
                  title="Review notes and discussion"
                  onClick={() => {
                    if (inspector) closeNotes();
                    else {setAgentPanel(null); setInspector(true);}
                  }}
                >
                  <WorkspaceIcon name="notes" size={16} />
                  Notes
                </button>
                <button type="button" className="icon-button" aria-label="Review settings" title="Review settings"
                  aria-haspopup="dialog" onClick={() => setPermissionsOpen(true)}>
                  <Settings2 size={16} aria-hidden="true" />
                </button>
              </div>
            </section>
            <nav className="review-tabs" aria-label="Review sections">
              <button
                className={tab === "overview" ? "active" : ""}
                aria-pressed={tab === "overview"}
                onClick={() => setTab("overview")}
              >
                <WorkspaceIcon name="overview" size={16} />
                Overview<span>{openThreads.length}</span>
              </button>
              <button
                className={tab === "changes" ? "active" : ""}
                aria-pressed={tab === "changes"}
                onClick={() => setTab("changes")}
              >
                <WorkspaceIcon name="changes" size={16} />
                Changes<span>{files.length}</span>
              </button>
              <button type="button" className="discussion-jump" aria-label="Jump to discussion" title="Jump to discussion"
                onClick={() => {
                  setDiscussionRequested(true);
                  setTab("overview");
                }}>
                <MessageSquare size={15} aria-hidden="true" />
                <span>Discussion</span>
              </button>
              <div className="snapshot-indicator">
                <label className="snapshot-picker">
                  <span className="sr-only">Snapshot history</span>
                  <select
                    value={historicId ?? detail.snapshot.id}
                    onChange={(e) => {
                      setHistoricId(
                        e.target.value === detail.snapshot.id
                          ? null
                          : e.target.value,
                      );
                      setFileKey(null);
                      setAnchor(null);
                    }}
                  >
                    {(historySnapshots.some(item => item.id === detail.snapshot.id)
                      ? historySnapshots.slice() : [...historySnapshots, detail.snapshot])
                      .reverse()
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.id === detail.snapshot.id
                            ? "Latest"
                            : "Snapshot"}{" "}
                          · {item.hash.slice(0, 7)}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
            </nav>
            {sequence && sequence.total > 1 && detail.id === selectedId && <nav className="review-sequence"
              aria-label={suggested.sequence ? "Suggested review order" : "Inbox review order"}>
              <span>Review {sequence.position} of {sequence.total}{!suggested.sequence && " · Inbox order"}</span>
              <div>
                <button type="button" className="button small" disabled={busy || !sequence.previous}
                  title={sequence.previous?.branch} onClick={() => navigateInSequence(sequence.previous!.id)}>
                  <ChevronLeft size={14} aria-hidden="true" />Previous review
                </button>
                <button type="button" className="button small" disabled={busy || !sequence.next}
                  title={sequence.next?.branch} onClick={() => navigateInSequence(sequence.next!.id)}>
                  Next review<ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            </nav>}
            {historicId && (
              <div className="history-banner">
                <BookOpen size={14} />
                Viewing an earlier snapshot. Comments here are read-only.
                <button
                  className="text-button"
                  onClick={() => setHistoricId(null)}
                >
                  Return to latest
                </button>
              </div>
            )}
            {check &&
              ["stale", "working_approved", "unresolved"].includes(
                check.status,
              ) && (
                <div className="history-banner status-notice">
                  <TriangleAlert size={14} />
                  {check.reason}
                </div>
              )}
            <div className="review-body">
              {historicId && !snapshot ? (
                <section className="loading-state" role="status">
                  <LoaderCircle className="spin" aria-hidden="true" />
                  Loading snapshot…
                </section>
              ) : tab === "overview" ? (
                <section className="overview">
                  <div className="overview-grid">
                  <div className="overview-reading">
                    {originPr?.description && <details className="bitbucket-description">
                      <summary>Pull request description</summary><p>{originPr.description}</p>
                    </details>}
                    <ReviewSummary key={originPr ? snapshot?.id : detail.id} review={{ ...detail, snapshot: snapshot ?? detail.snapshot }} mode={context.mode}
                      onAsk={context.mode === "local" ? opener => openAgent("summary", opener) : undefined}
                      text={summary} onChange={setSummary} busy={busy} readOnly={readonly}
                      onSave={() => run(() => source.summary(detail.id, summary, originPr ? snapshot?.id : undefined), "Summary saved")}
                      onDelete={() => run(() => source.summary(detail.id, "", originPr ? snapshot?.id : undefined), "Summary deleted")} />
                  <section className="overview-discussion" aria-labelledby="review-discussion">
                  <div className="section-heading">
                    <h2 id="review-discussion" tabIndex={-1} ref={discussionHeading}>Discussion</h2>
                    <span className="count">{detail.threads.length}</span>
                  </div>
                  {!readonly && (
                    <DraftCommentComposer
                      key={`review:${detail.id}:${detail.snapshot.id}`}
                      label="Review comment"
                      busy={busy}
                      onSave={(body) =>
                        run(
                          () =>
                            source.comment(detail.id, {
                              subject: "review",
                              snapshotId: detail.snapshot.id,
                              fileKey: "",
                              side: "new",
                              line: 0,
                              body,
                            }),
                          "Comment added to your draft",
                        )
                      }
                    />
                  )}
                  {detail.threads.length ? (
                    detail.threads.map(thread => {
                      const earlier = thread.snapshotId !== detail.snapshot.id;
                      const locationFiles = earlier
                        ? historySnapshots.find(snapshot => snapshot.id === thread.snapshotId)?.files ?? []
                        : detail.snapshot.files;
                      const isLine = !thread.subject || thread.subject === "line";
                      return <div key={thread.id} className="overview-thread">
                        {thread.subject === "review" ? <div className="thread-location">
                          <MessageSquare size={13} aria-hidden="true" />
                          <span>Whole review</span>
                          {earlier && <span className="pill">Earlier snapshot</span>}
                        </div> : <>
                          <button type="button" className="thread-location" onClick={() => jumpToThread(thread)}>
                            <FileCode2 size={13} aria-hidden="true" />
                            <span>{threadLocation(thread, locationFiles)}</span>
                            {earlier && <span className="pill">Earlier snapshot</span>}
                            <span className="thread-jump-label">Jump to diff <ArrowUpRight size={13} aria-hidden="true" /></span>
                          </button>
                          {isLine && <DiscussionCode thread={thread}
                            file={earlier ? undefined : detail.snapshot.files.find(file => file.key === thread.fileKey)}
                            loadSnapshot={earlier ? loadSavedSnapshot : undefined} />}
                        </>}
                        {renderThread(thread, undefined, thread.subject === "review")}
                      </div>;
                    })
                  ) : null}
                  </section>
                  <AgentReceipt review={detail} />
                  {detail.submissions.length > 0 && <>
                  <div className="section-heading">
                    <h2>Activity</h2>
                  </div>
                  {detail.submissions.map((sub) => (
                      <div className="activity-row" key={sub.id}>
                        <CheckCheck size={15} />
                        <span>
                          {sub.verdict === "approve"
                            ? "Review approved"
                            : sub.verdict === "request_changes"
                              ? "Changes requested"
                              : "Review submitted"}
                        </span>
                        <time>{shortDate(sub.createdAt)}</time>
                      </div>
                    ))}
                  </>}
                  {context.mode === "hosted" ? (
                    <>
                      <PublicationPanel
                        review={detail}
                        onChanged={() => void run(refresh)}
                      />
                      <ForgeStatusPanel
                        key={detail.id}
                        review={detail}
                        onChanged={() => void run(refresh)}
                      />
                      <ForgeFeedbackPanel
                        key={detail.id}
                        review={detail}
                        onChanged={() => void run(refresh)}
                      />
                    </>
                  ) : null}
                  </div>
                  <aside className="review-properties" aria-label="Review details">
                    <h2>Review details</h2>
                    <dl>
                      {originPr && <>
                        <dt>Pull request</dt><dd><a className="bitbucket-pr-link" href={originPr.url} target="_blank" rel="noopener noreferrer">{originPr.repository} #{originPr.number}</a></dd>
                        <dt>Source</dt><dd><code title={originPr.source.commit}>{originPr.source.commit.slice(0, 8)}</code></dd>
                        <dt>Destination</dt><dd><code title={originPr.destination.commit}>{originPr.destination.commit.slice(0, 8)}</code></dd>
                      </>}
                      <dt>Snapshot</dt><dd><code>{snapshot?.hash.slice(0, 7)}</code></dd>
                      <dt>Captured</dt><dd>{snapshot && shortDate(snapshot.createdAt)}</dd>
                      <dt>Changes</dt><dd>{files.length} {files.length === 1 ? "file" : "files"} <span className="added">+{totals.add}</span> <span className="deleted">−{totals.del}</span></dd>
                      <dt>Viewed</dt><dd>{viewedCount} of {files.length}</dd>
                    </dl>
                  </aside>
                  {context.mode === "local" && !originPr && <details className="overview-section review-sharing">
                    <summary><h2>Review sharing</h2><ChevronDown size={15} /></summary>
                    <SyncPanel review={detail} onError={setError} />
                  </details>}
                  </div>
                </section>
              ) : (
                <>
                  {(filesModal ? filesDrawer : sidebar) && (
                    <FilesContainer
                      id="review-files"
                      ref={(element) => {
                        filesElement.current = element;
                      }}
                      className={`file-sidebar ${filesModal ? "files-dialog" : ""}`}
                      role={filesModal ? "dialog" : undefined}
                      aria-label="Files changed"
                      aria-modal={filesModal ? true : undefined}
                      onCancel={(event) => {
                        event.preventDefault();
                        closeFiles();
                      }}
                      onClick={(event) => {
                        if (
                          filesModal &&
                          event.target === event.currentTarget
                        ) {
                          const rect =
                            event.currentTarget.getBoundingClientRect();
                          if (
                            event.clientX < rect.left ||
                            event.clientX > rect.right ||
                            event.clientY < rect.top ||
                            event.clientY > rect.bottom
                          )
                            closeFiles();
                        }
                      }}
                    >
                      {!filesModal && <PanelResizeHandle panel="files" />}
                      <div className="file-sidebar-title">
                        <strong>Files changed</strong>
                        <button
                          className="icon-button"
                          aria-label={
                            filesModal ? "Close file list" : "Hide file list"
                          }
                          onClick={() => {
                            if (filesModal) closeFiles();
                            else {
                              setSidebar(false);
                              filesTrigger.current?.focus();
                            }
                          }}
                        >
                          {filesModal ? (
                            <X size={16} />
                          ) : (
                            <PanelLeftClose size={15} />
                          )}
                        </button>
                      </div>
                      <div className="files-progress">
                        <div>
                          <span>
                            {viewedCount} of {files.length} viewed
                          </span>
                          <span>
                            {files.length
                              ? Math.round((viewedCount / files.length) * 100)
                              : 0}
                            %
                          </span>
                        </div>
                        <progress value={viewedCount} max={files.length || 1} />
                      </div>
                      <div className="file-filter">
                        <Search size={13} aria-hidden="true" />
                        <input type="search" aria-label="Filter files" placeholder="Filter files…"
                          value={fileQuery} onChange={event => setFileQuery(event.target.value)}
                          aria-invalid={fileFilterError ? true : undefined}
                          aria-describedby={fileFilterError ? "file-filter-message" : undefined} />
                        <button aria-label="Use regular expression" title="Use regular expression"
                          aria-pressed={fileRegex} onClick={() => setFileRegex(!fileRegex)}>
                          <Regex size={15} />
                        </button>
                      </div>
                      <div className="file-list" aria-label="Changed files">
                        {fileFilterError ? <p id="file-filter-message" className="file-list-message" role="alert">{fileFilterError}</p>
                          : fileQuery && !matchingFiles.length && <p className="file-list-message" role="status">
                            {fileFilterPending ? "Searching…" : "No matching files."}
                          </p>}
                        <ChangedFileTree key={detail.id} root={tree.root} matches={matchingFiles}
                          filtering={!!fileQuery} active={file} stats={target => fileStats.get(target.key)!}
                          isViewed={target => !!viewed[viewedKeys.get(target.key)!]}
                          commentCount={target => fileCommentCounts.get(target.key) ?? 0}
                          testGroup={hasTestGroup ? {root:tree.testRoot, count:testCount, expanded:testGroupExpanded, onToggle:toggleTestGroup} : undefined}
                          onOpen={target => {
                            openFile(target);
                            if (filesModal) closeFiles();
                          }} />
                      </div>
                      <div className="file-sidebar-footer">
                        <span className="added">+{totals.add}</span>
                        <span className="deleted">−{totals.del}</span>
                        <span>across {files.length} files</span>
                      </div>
                    </FilesContainer>
                  )}
                  <section className="diff-pane">
                    {findOpen && snapshot && <ReviewFind key={snapshot.id} files={snapshot.files}
                      onJump={(target, side, line) => {
                        setFindMatch({ fileKey: target.key, snapshotId: snapshot.id, side, line });
                        selectFile(target.key);
                      }}
                      onClear={() => setFindMatch(null)}
                      onClose={() => {
                        setFindOpen(false);
                        setFindMatch(null);
                        diffScroller.current?.focus();
                      }} />}
                    {file || hasTestGroup ? (
                      <>
                        {file && <div className="diff-toolbar">
                          <div className="diff-file-name">
                            <FileCode2 size={15} />
                            <span title={file.path}>{file.path}</span>
                            <span className="added">+{fileStats.get(file.key)!.add}</span>
                            <span className="deleted">−{fileStats.get(file.key)!.del}</span>
                          </div>
                          <div className="diff-toolbar-actions">
                            <button type="button" className="icon-button" aria-label="Find in changes"
                              title="Find in changes (⌘F / Ctrl+F)" aria-keyshortcuts="Meta+F Control+F"
                              aria-expanded={findOpen} onClick={openReviewFind}>
                              <Search size={15} aria-hidden="true" />
                            </button>
                            {files.length > 1 && (
                              <button type="button" className="button small diff-collapse-all"
                                aria-label={bulkCollapseLabel} title={bulkCollapseLabel}
                                onClick={() => {
                                  setCollapsedFileKeys(allFilesCollapsed ? new Set() : new Set(files.map(target => target.key)));
                                  if (testCount) setTestGroupExpanded(allFilesCollapsed);
                                }}>
                                {allFilesCollapsed
                                  ? <ChevronsUpDown size={15} aria-hidden="true" />
                                  : <ChevronsDownUp size={15} aria-hidden="true" />}
                                <span>{bulkCollapseLabel}</span>
                              </button>
                            )}
                            <button
                              className="button small file-comment-button"
                              disabled={busy || readonly}
                              aria-label="Comment on file"
                              title="Comment on the whole file"
                              onClick={() => {
                                expandFile(file.key);
                                if (fileComment?.fileKey !== file.key || fileComment.snapshotId !== snapshot?.id) setFileCommentBody("");
                                setFileComment({
                                  fileKey: file.key,
                                  snapshotId: snapshot!.id,
                                });
                              }}
                            >
                              <MessageSquarePlus size={15} />
                              <span>Comment</span>
                            </button>
                            <div className="segmented" role="group" aria-label="Diff layout">
                              <button
                                aria-pressed={layout === "split"}
                                onClick={() => setLayout("split")}
                              >
                                Split
                              </button>
                              <button
                                aria-pressed={layout === "unified"}
                                onClick={() => setLayout("unified")}
                              >
                                Unified
                              </button>
                            </div>
                            <label className="viewed-toggle">
                              <input
                                type="checkbox"
                                checked={!!viewed[viewedKeys.get(file.key)!]}
                                onChange={event => {
                                  const value = event.target.checked;
                                  const key = viewedKeys.get(file.key)!;
                                  setViewed(prev => ({ ...prev, [key]: value }));
                                }}
                              />
                              <span>Viewed</span>
                            </label>
                          </div>
                        </div>}
                        <DiffScroller key={`${detail.id}:${historicId ?? "latest"}`}
                          ref={diffScroller} files={diffFiles} activeFileKey={file?.key ?? ""}
                          onActiveFileChange={key => {
                            markPreviousFileViewed(key);
                            setFileKey(key);
                          }} renderState={diffRenderState} deferFiles={deferFileDiffs}
                          pinnedFileKeys={[anchor?.fileKey, fileComment?.fileKey].filter(key => key !== undefined)}
                          collapsedFileKeys={collapsedFileKeys} onToggleFileCollapse={toggleFileCollapse}
                          testGroup={hasTestGroup ? {start:diffFiles.length - (testGroupExpanded ? testCount : 0),
                            count:testCount, expanded:testGroupExpanded, onToggle:toggleTestGroup} : undefined}
                          renderFile={renderFileDiff} />
                        {file && <div className="diff-bottom">
                          <span>
                            Click or drag line numbers to comment.
                          </span>
                          <div>
                            <button
                              className="icon-button"
                              aria-label="Previous file"
                              disabled={fileIndex <= 0}
                              onClick={() =>
                                openFile(matchingFiles[fileIndex - 1])
                              }
                            >
                              <ArrowUp size={14} />
                            </button>
                            <span>
                              {fileIndex === -1 ? `${matchingFiles.length} matching` : `${fileIndex + 1} / ${matchingFiles.length}`}
                            </span>
                            <button
                              className="icon-button"
                              aria-label="Next file"
                              disabled={fileIndex >= matchingFiles.length - 1}
                              onClick={() =>
                                openFile(matchingFiles[fileIndex + 1])
                              }
                            >
                              <ArrowDown size={14} />
                            </button>
                          </div>
                        </div>}
                      </>
                    ) : files.length ? (
                      <div className="empty-file"><Search size={28} /><h2>No matching files</h2></div>
                    ) : (
                      <div className="empty-file">
                        <CheckCheck size={32} />
                        <h2>No changes to review</h2>
                        <p>This snapshot matches the selected base.</p>
                        <button
                          className="button"
                          disabled={busy || detail.status === "archived"}
                          onClick={() =>
                            void run(async () => {
                              await source.capture(detail.id);
                              setHistoricId(null);
                              setCheck(await source.check(detail.id));
                            }, "Snapshot refreshed")
                          }
                        >
                          {context.mode === "hosted"
                            ? "Reload saved review"
                            : originPr ? "Refresh from Bitbucket" : "Refresh snapshot"}
                        </button>
                      </div>
                    )}
                  </section>
                </>
              )}
              {inspector && !notesModal && <PanelResizeHandle panel="notes" />}
              {inspector && (
                <NotesContainer
                  id="review-notes"
                  ref={(node) => {
                    notesElement.current = node;
                  }}
                  className={`notes-panel ${notesModal ? "notes-dialog" : ""}`}
                  role={notesModal ? "dialog" : undefined}
                  aria-label="Review notes"
                  aria-modal={notesModal ? true : undefined}
                  onCancel={(event) => {
                    event.preventDefault();
                    closeNotes();
                  }}
                  onClick={(event) => {
                    if (notesModal && event.target === event.currentTarget) {
                      const bounds =
                        event.currentTarget.getBoundingClientRect();
                      if (
                        event.clientX < bounds.left ||
                        event.clientX > bounds.right ||
                        event.clientY < bounds.top ||
                        event.clientY > bounds.bottom
                      )
                        closeNotes();
                    }
                  }}
                >
                  <div className="section-heading">
                    <h3>Review notes</h3>
                    <button
                      className="icon-button"
                      aria-label="Close notes"
                      onClick={closeNotes}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <p className="muted">
                    Keep decisions and follow-ups with the review.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (note.trim())
                        void run(async () => {
                          await source.note(detail.id, note);
                          setNote("");
                        }, "Note added");
                    }}
                  >
                    <MarkdownEditor label="New review note" value={note} onChange={setNote} placeholder="Add a note…" />
                    <button
                      className="button small"
                      disabled={busy || !note.trim()}
                    >
                      <Plus size={13} />
                      Add note
                    </button>
                  </form>
                  <div className="note-list">
                    {detail.notes?.map((n) => (
                      <article className="note" key={n.id}>
                        <SummaryMarkdown text={n.body} />
                        <time>{shortDate(n.createdAt)}</time>
                      </article>
                    ))}
                  </div>
                  <div className="notes-actions">
                    <button
                      className="button small"
                      disabled={busy || context.mode === "hosted"}
                      title={
                        context.mode === "hosted"
                          ? "Request a new snapshot from your local workspace"
                          : undefined
                      }
                      onClick={() =>
                        void run(
                          () => source.requestReview(detail.id),
                          "Review requested",
                        )
                      }
                    >
                      <Send size={13} />
                      Request another review
                    </button>
                    <a
                      className="button small"
                      href={`/api/v1/reviews/${encodeURIComponent(detail.id)}/export`}
                      download
                    >
                      Export Markdown
                    </a>
                  </div>
                </NotesContainer>
              )}
              {agentVisible && agentPanel && snapshot && <AgentChatPanel key={agentPanel.key}
                review={{...detail, snapshot}} initialTask={agentPanel.task} onClose={closeAgent}
                onOpenSettings={openAgentSettings} onChangeReview={refresh} />}
            </div>
            <footer className="submit-bar">
              <div className="draft-status">
                <span className="draft-icon">
                  <MessageSquare size={16} />
                </span>
                <div>
                  <strong>
                    {drafts.length
                      ? `${drafts.length} draft comment${drafts.length === 1 ? "" : "s"}`
                      : (receipt?.label ?? "No draft comments")}
                  </strong>
                  {(drafts.length > 0 || receipt) && (
                    <span>
                      {drafts.length
                        ? "Private until submitted."
                        : receipt?.ack
                          ? "Agent acknowledgment recorded for this submission."
                          : "Available to agents through Preflight."}
                    </span>
                  )}
                </div>
              </div>
              <div className={nextReviewId ? "submit-controls has-next-review" : "submit-controls"}>
                <label className="verdict-select">
                  <span className="sr-only">Review verdict</span>
                  <select
                    value={verdict}
                    onChange={(e) => setVerdict(e.target.value as Verdict)}
                  >
                    <option value="comment">Comment</option>
                    <option value="request_changes">Request changes</option>
                    <option value="approve">Approve</option>
                  </select>
                  <ChevronDown size={13} />
                </label>
                <button
                  className={nextReviewId ? "button" : "button primary"}
                  disabled={busy || !detail.snapshot || readonly}
                  onClick={() => submitCurrentReview()}
                  data-shortcut="review"
                  aria-keyshortcuts="Meta+Enter Control+Enter"
                >
                  <Check size={15} />
                  {busy ? "Saving…" : "Submit review"}<ShortcutHint />
                </button>
                {nextReviewId && <button type="button"
                  className="button primary submit-and-next"
                  disabled={busy || !detail.snapshot || readonly}
                  onClick={() => submitCurrentReview(nextReviewId)}>
                  Submit and go to next review<ChevronRight size={15} aria-hidden="true" />
                </button>}
              </div>
            </footer>
          </>
        ) : (
          <main className="empty-file">
            <TriangleAlert />
            <h2>
              {detail
                ? "Waiting for the first snapshot"
                : "Review could not be opened"}
            </h2>
            {detail && (
              <p>
                Request a review from the connected local workspace to upload
                its first snapshot.
              </p>
            )}
            {detail?.id === selectedId && (
              <button type="button" className="button" aria-haspopup="dialog" onClick={() => setPermissionsOpen(true)}>
                <Settings2 size={15} aria-hidden="true" />Review settings
              </button>
            )}
            <button className="button" onClick={() => setSelectedId(null)}>
              Back to inbox
            </button>
          </main>
        )}
      </div>
      {permissionsOpen && detail && (
        <AgentPermissionsSettings reviewId={detail.id} source={source} canPublish={!originPr} busy={busy}
          onCompare={context.mode === "local" && !detail.source && detail.status !== "archived" ? openComparison : undefined}
          onDeleteReview={() => deleteReview(detail.id)}
          onClose={() => setPermissionsOpen(false)} />
      )}
      {settings && detail && !detail.source && (
        <ReviewSettings
          review={detail}
          busy={busy}
          error={error}
          onClose={() => setSettings(false)}
          onSave={(input) =>
            run(async () => {
              await source.updateReview(detail.id, input);
              setSettings(false);
              setHistoricId(null);
            }, "Review settings updated")
          }
        />
      )}{" "}
      {newReview && context.mode === "local" && (
        <NewReviewModal
          initialPath={projects.find(item => item.id === project)?.repoPath ?? ""}
          busy={busy}
          onClose={() => setNewReview(false)}
          onCreate={(input) =>
            run(async () => {
              const created = await source.createReview(input);
              setSelectedId(created.id, reviewProject(created));
              setNewReview(false);
            }, "Review created")
          }
        />
      )}
      {newReview && context.mode === "hosted" && (
        <PairingModal onClose={() => setNewReview(false)} />
      )}
      {showHelp && <HelpModal onClose={() => setShowHelp(false)} />}{" "}
      {toast && (
        <div className="toast" role="status">
          <Check size={15} />
          {toast}
          <button
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function statusLabel(status: string) {
  return (
    (
      {
        open: "In review",
        pending: "In review",
        approved: "Approved",
        working_approved: "Working changes approved",
        stale: "Approval outdated",
        request_changes: "Changes requested",
        comment: "Commented",
        unresolved: "Unresolved feedback",
        archived: "Archived",
      } as Record<string, string>
    )[status] ?? status
  );
}

function agentReceipt(review: ReviewDetail) {
  const submission = [...review.submissions]
    .filter((item) => item.authorKind !== "agent")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (
    !submission ||
    !["approve", "request_changes"].includes(submission.verdict)
  )
    return null;
  const ack = [...(review.acknowledgments ?? [])]
    .filter(
      (item) =>
        item.authorKind === "agent" &&
        item.submissionIds.includes(submission.id),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return {
    submission,
    ack,
    label: ack ? `Acknowledged by ${ack.authorName}` : "Ready for agent",
  };
}
function AgentReceipt({ review }: { review: ReviewDetail }) {
  const receipt = agentReceipt(review);
  if (!receipt) return null;
  return (
    <div className="agent-receipt" role="status">
      <strong>{receipt.label}</strong>
      {receipt.submission.snapshotId !== review.snapshot.id && (
        <span className="pill">Earlier snapshot</span>
      )}
      <p>
        {receipt.ack
          ? `Acknowledged ${new Date(receipt.ack.createdAt).toLocaleString()}${receipt.ack.sessionId ? ` · Session ${receipt.ack.sessionId}` : ""}.`
          : "Available to agents through Preflight. Configured hooks surface it on their next interaction."}
      </p>
    </div>
  );
}
