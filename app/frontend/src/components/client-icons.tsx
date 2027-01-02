export type BrandIconKind =
  | "claude"
  | "grok"
  | "muse"
  | "codex"
  | "antigravity"
  | "generic";

export function resolveBrandIconKind(label: string): BrandIconKind {
  const normalized = label.toLowerCase();
  if (normalized.includes("claude")) return "claude";
  if (normalized.includes("grok")) return "grok";
  if (normalized.includes("muse")) return "muse";
  if (normalized.includes("codex")) return "codex";
  if (normalized.includes("antigravity") || normalized.includes("gemini")) {
    return "antigravity";
  }
  return "generic";
}

export function ClientBrandIcon({
  kind,
  size = 16,
  className,
}: {
  kind: BrandIconKind;
  size?: number;
  className?: string;
}) {
  if (kind === "claude") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          d="M8 1.4v13.2M2.3 4.7l11.4 6.6M13.7 4.7L2.3 11.3M4.7 2.3l6.6 11.4M11.3 2.3L4.7 13.7"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (kind === "grok") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          d="M11.9 3.6A5.6 5.6 0 1 0 13.4 9.5M6.3 11.7L13.2 2.4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "muse") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          d="M2.2 10.6c0-2.6 1.4-5.2 2.9-5.2 1.2 0 2 1.5 2.9 3.1.9-1.6 1.7-3.1 2.9-3.1 1.5 0 2.9 2.6 2.9 5.2 0 1.4-.9 2.2-2 2.2-1.2 0-2-1-3.8-3.8-1.8 2.8-2.6 3.8-3.8 3.8-1.1 0-2-.8-2-2.2Z"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "codex") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <rect
          x="1.75"
          y="2.5"
          width="12.5"
          height="11"
          rx="2.5"
          stroke="currentColor"
          strokeWidth="1.35"
        />
        <path
          d="M5 6.4 7.3 8 5 9.6M8.7 9.6h2.4"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "antigravity") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          d="M8 1.6c.4 3.4 3 6 6.4 6.4-3.4.4-6 3-6.4 6.4-.4-3.4-3-6-6.4-6.4 3.4-.4 6-3 6.4-6.4Z"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="8" cy="8" r="1.8" fill="currentColor" />
    </svg>
  );
}
