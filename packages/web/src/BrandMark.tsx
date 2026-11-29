export function BrandMark({
  className = "",
  decorative = false,
}: {
  className?: string;
  decorative?: boolean;
}) {
  return (
    <span className={`brand-mark ${className}`}>
      <img
        src="/brand/preflight-icon.svg"
        width="32"
        height="32"
        alt={decorative ? "" : "Preflight"}
        draggable={false}
      />
    </span>
  );
}
