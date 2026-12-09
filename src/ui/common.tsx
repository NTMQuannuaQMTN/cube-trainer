import type { ReactNode } from "react";

type IconName = "check" | "cross" | "warning" | "info" | "play" | "pause" | "flag" | "video" | "trash" | "edit" | "target" | "clock" | "spark";

const PATHS: Record<IconName, ReactNode> = {
  check: <path d="M4 10.5l3.5 3.5L16 5.5" />,
  cross: <path d="M5 5l10 10M15 5L5 15" />,
  warning: (
    <>
      <path d="M10 2.8L18 17H2z" />
      <path d="M10 8v4M10 14.6v.2" />
    </>
  ),
  info: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 9v5M10 6.2v.2" />
    </>
  ),
  play: <path d="M6 4l10 6-10 6z" />,
  pause: <path d="M6 4v12M14 4v12" />,
  flag: <path d="M5 18V3M5 3h10l-2 4 2 4H5" />,
  video: (
    <>
      <rect x="2.5" y="5" width="11" height="10" rx="2" />
      <path d="M13.5 9l4-2.5v7l-4-2.5" />
    </>
  ),
  trash: <path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11" />,
  edit: <path d="M4 16l1-4 8.5-8.5 3 3L8 15z" />,
  target: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <circle cx="10" cy="10" r="3.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 5.5V10l3 2" />
    </>
  ),
  spark: <path d="M10 2v5M10 13v5M2 10h5M13 10h5M4.5 4.5l3 3M12.5 12.5l3 3M15.5 4.5l-3 3M7.5 12.5l-3 3" />,
};

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {PATHS[name]}
      </g>
    </svg>
  );
}

export type Tone = "success" | "mistake" | "warning" | "info" | "neutral" | "selected";

const TONE_ICON: Record<Tone, IconName | null> = {
  success: "check",
  mistake: "cross",
  warning: "warning",
  info: "info",
  neutral: null,
  selected: "check",
};

/** Status pill: always carries a text label and (for status tones) an icon, never colour alone. */
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  const icon = TONE_ICON[tone];
  return (
    <span className={`badge badge-${tone}`}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

export function Notice({ tone, title, children, role }: { tone: Tone; title?: string; children: ReactNode; role?: "status" | "alert" }) {
  const icon = TONE_ICON[tone] ?? "info";
  return (
    <div className={`notice notice-${tone}`} role={role}>
      <Icon name={icon} />
      <div>
        {title && <strong className="notice-title">{title}</strong>}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
