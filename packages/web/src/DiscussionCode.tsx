import { useEffect, useState } from "react";
import type { DiffFile, Snapshot, Thread } from "./types";

export function DiscussionCode({ thread, file, loadSnapshot }: {
  thread: Thread;
  file?: DiffFile;
  loadSnapshot?: (id: string) => Promise<Snapshot>;
}) {
  const { snapshotId, fileKey, side, line, endLine } = thread;
  const [historicalFile, setHistoricalFile] = useState<DiffFile>();
  useEffect(() => {
    if (!loadSnapshot) return;
    let active = true;
    loadSnapshot(snapshotId).then(snapshot => {
      if (active) setHistoricalFile(snapshot.files.find(file => file.key === fileKey));
    }).catch(() => {});
    return () => { active = false; };
  }, [loadSnapshot, snapshotId, fileKey]);

  const lines = (file ?? historicalFile)?.lines.filter(row =>
    row.side === side && row.line >= line && row.line <= (endLine ?? line));
  if (!lines?.length) return null;
  return <div className="discussion-code" role="region" aria-label="Commented lines" tabIndex={0}>
    {lines.map(row => <div key={row.line} className={`discussion-code-line discussion-code-${row.type}`}>
      <span className="discussion-line-number">{row.line}</span>
      <code>{row.text}</code>
    </div>)}
  </div>;
}
