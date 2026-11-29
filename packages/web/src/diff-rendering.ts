/// <reference types="vite/client" />
import { getFiletypeFromFileName, preloadHighlighter, resolveLanguages } from "@pierre/diffs";
import { WorkerPoolManager } from "@pierre/diffs/worker";
import workerUrl from "@pierre/diffs/worker/worker-portable.js?url";

export const diffThemes = { dark: "github-dark", light: "github-light" } as const;
let pool: WorkerPoolManager | undefined;

export function getDiffWorkerPool(path?: string) {
  if (typeof Worker === "undefined") return undefined;
  pool ??= new WorkerPoolManager({
    poolSize: 1,
    workerFactory: () => new Worker(workerUrl, { type: "module", name: "Preflight diff highlighting" }),
  }, {
    theme: diffThemes,
    langs: path ? [getFiletypeFromFileName(path)] : [],
  });
  return pool;
}

export function warmDiffRendering(theme: keyof typeof diffThemes, path?: string) {
  const lang = path ? getFiletypeFromFileName(path) : undefined;
  if (!getDiffWorkerPool(path)?.isWorkingPool()) {
    void preloadHighlighter({ themes: [diffThemes[theme]], langs: lang ? [lang] : [] }).catch(() => {});
  } else if (lang && lang !== "ansi" && lang !== "text") {
    // A pool started on the queue has no file context. Resolve the grammar
    // now so its next highlight can immediately send it to the worker.
    void resolveLanguages([lang]).catch(() => {});
  }
}
