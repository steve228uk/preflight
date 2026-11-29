export type InboxFilter = { project: string | null; attentionOnly: boolean };
type Entry = InboxFilter & { stack: string; index: number };
const defaultFilter: InboxFilter = {project: null, attentionOnly: false};
const stateKey = "preflightWorkspace";

export class WorkspaceHistory {
  private lastIndex = 0;
  private stack = "";

  constructor(private history: Pick<History, "state" | "pushState" | "replaceState">, private storage?: Pick<Storage, "getItem" | "setItem">) {}

  read() {
    let entry: Entry = this.history.state?.[stateKey];
    if (!entry || typeof entry.stack !== "string" || !Number.isSafeInteger(entry.index) || entry.index < 0) {
      entry = {...defaultFilter, stack: crypto.randomUUID(), index: 0};
      this.history.replaceState({...this.history.state, [stateKey]: entry}, "");
    }
    if (this.stack !== entry.stack) {
      this.stack = entry.stack;
      this.lastIndex = entry.index;
      try {
        const stored = Number(this.storage?.getItem("preflight.history." + entry.stack));
        if (Number.isSafeInteger(stored)) this.lastIndex = Math.max(entry.index, stored);
      } catch {}
    }
    return {...entry, canGoBack: entry.index > 0, canGoForward: entry.index < this.lastIndex};
  }

  push(url: URL, filter: InboxFilter) {
    const current = this.read();
    const index = current.index + 1;
    this.history.pushState({[stateKey]: {...filter, stack: current.stack, index}}, "", url);
    this.lastIndex = index;
    try {this.storage?.setItem("preflight.history." + current.stack, String(index));} catch {}
    return this.read();
  }
}
