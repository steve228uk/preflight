import { useEffect, useMemo, useState } from "react";
import type { DiffFile } from "./types";

type RegexResult = { matches?: number[]; error?: string };
type FileFilterResult = { matches: DiffFile[]; pending?: boolean; error?: string };

export function useFileFilter(files: DiffFile[], query: string, regex: boolean): FileFilterResult {
  const [result, setResult] = useState<{
    files: DiffFile[];
    query: string;
    matches: DiffFile[];
    error?: string;
  }>();
  useEffect(() => {
    if (!regex || !query || !files.length) {
      setResult(undefined);
      return;
    }
    const worker = new Worker(new URL("./file-filter.worker.ts", import.meta.url), { type: "module" });
    const finish = ({ matches = [], error }: RegexResult) => {
      worker.terminate();
      window.clearTimeout(timeout);
      setResult({ files, query, matches: matches.map(index => files[index]), error });
    };
    const timeout = window.setTimeout(() => finish({ error: "Pattern timed out. Try a simpler expression." }), 1500);
    worker.onmessage = (event: MessageEvent<RegexResult>) => finish(event.data);
    worker.onerror = () => finish({ error: "File search unavailable." });
    worker.postMessage({
      pattern: query,
      paths: files.map(file => file.oldPath ? [file.path, file.oldPath] : [file.path]),
    });
    return () => {
      window.clearTimeout(timeout);
      worker.terminate();
    };
  }, [files, query, regex]);

  return useMemo(() => {
    if (!query || !files.length) return { matches: files };
    if (regex) {
      if (result?.files === files && result.query === query) return result;
      return { matches: [], pending: true };
    }
    const term = query.toLowerCase();
    const matches = files.filter(file => file.path.toLowerCase().includes(term) || file.oldPath?.toLowerCase().includes(term));
    return { matches };
  }, [files, query, regex, result]);
}
