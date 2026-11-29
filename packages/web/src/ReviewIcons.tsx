import {
  Archive,
  CheckCircle2,
  CircleDot,
  Clock3,
  FileMinus2,
  FilePenLine,
  FilePlus2,
  FileQuestion,
  FileSymlink,
  MessageSquare,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
export function ReviewStatusIcon({
  status,
  size = 14,
}: {
  status: string;
  size?: number;
}) {
  const Icon =
    status === "approved" || status === "working_approved"
      ? CheckCircle2
      : status === "stale"
        ? RotateCcw
        : status === "waiting_on_agent"
          ? Clock3
          : status === "archived"
            ? Archive
            : status === "request_changes" || status === "unresolved"
              ? TriangleAlert
              : status === "comment"
                ? MessageSquare
                : CircleDot;
  return <Icon className={`review-status review-status-${status}`} size={size} aria-hidden="true" />;
}
export function FileStatusIcon({ status }: { status: string }) {
  const [Icon, label]: [typeof FilePlus2, string] =
    status === "A"
      ? [FilePlus2, "Added"]
      : status === "D"
        ? [FileMinus2, "Deleted"]
        : status === "R"
          ? [FileSymlink, "Renamed"]
          : status === "?"
            ? [FileQuestion, "Untracked"]
            : [FilePenLine, "Modified"];
  return (
    <span
      className={`file-status file-status-${status === "A" ? "added" : status === "D" ? "deleted" : "modified"}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon size={14} aria-hidden="true" />
    </span>
  );
}
