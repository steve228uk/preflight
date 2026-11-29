type WorkspaceIconName =
  | "inbox"
  | "files"
  | "notes"
  | "changes"
  | "overview"
  | "ask-agent"
  | "refresh-snapshot";

export function WorkspaceIcon({
  name,
  size = 16,
  className,
}: {
  name: WorkspaceIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <use href={`/icons/${name}.svg#glyph`} />
    </svg>
  );
}
