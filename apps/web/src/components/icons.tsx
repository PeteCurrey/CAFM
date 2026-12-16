/**
 * A small hairline icon set.
 *
 * Hand-drawn rather than pulled from an icon library because the weight matters here: the
 * type is Work Sans 200/300 and the cards are separated by 1px hairlines, so a stock set's
 * 2px stroke reads as heavy and breaks the page. These are 1.25, which sits with the text.
 *
 * Everything inherits `currentColor` and sizes from the `size` prop, so an icon never
 * carries a colour of its own — the palette rule in CLAUDE.md applies here too.
 */

interface IconProps {
  size?: number;
  className?: string;
}

function Svg({ size = 18, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...(className === undefined ? {} : { className })}
    >
      {children}
    </svg>
  );
}

/** Jobs: a spanner, the one unambiguous trade icon. */
export function JobsIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M14.7 6.3a4 4 0 0 1-5.1 5.1l-5.4 5.4a1.8 1.8 0 0 0 2.5 2.5l5.4-5.4a4 4 0 0 0 5.1-5.1l-2.3 2.3-2.2-.6-.6-2.2Z" />
    </Svg>
  );
}

export function ScheduleIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </Svg>
  );
}

export function SitesIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 21h18M5 21V6l7-3 7 3v15" />
      <path d="M9.5 10h.01M14.5 10h.01M9.5 14h.01M14.5 14h.01M10.5 21v-3.5h3V21" />
    </Svg>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 7h10M18 7h2M4 12h3M11 12h9M4 17h7M15 17h5" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="13" cy="17" r="2" />
    </Svg>
  );
}

export function OrganisationIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4" y="3" width="10" height="18" rx="1.5" />
      <path d="M14 9h5a1.5 1.5 0 0 1 1.5 1.5V21M7 7h4M7 11h4M7 15h4M17 13h1M17 17h1" />
    </Svg>
  );
}

export function PersonIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </Svg>
  );
}

export function PeopleIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19a6 6 0 0 1 12 0M16 5.3a3.2 3.2 0 0 1 0 5.4M18 19a6 6 0 0 0-2.5-4.9" />
    </Svg>
  );
}

export function SignOutIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M14 20H6a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 6 4h8M17 15l3-3-3-3M20 12H10" />
    </Svg>
  );
}

/** Points the way the rail is about to move, so the control explains itself. */
export function CollapseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13 7l-5 5 5 5M19 5v14" />
    </Svg>
  );
}

export function ExpandIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M11 7l5 5-5 5M5 5v14" />
    </Svg>
  );
}
