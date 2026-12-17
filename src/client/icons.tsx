/**
 * Inline 16×16 icons for the review panel.
 *
 * The plugin must not import platform UI packages (their surface changes without
 * notice), so every glyph is drawn here with `currentColor` and sized by the caller.
 * They are decorative: each is paired with a label or a `title` on its control.
 */
import type { JSX } from 'react'

/** Shared icon props. */
export interface IconProps {
  /** Rendered square size in CSS pixels. */
  readonly size?: number
  /** Extra class from the consuming CSS module. */
  readonly className?: string
}

function Frame({ size = 16, className, children }: IconProps & { children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

/** Branch graph: the sidebar chip and the panel title. */
export function BranchGlyph({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <circle cx="4.5" cy="4" r="1.5" />
      <circle cx="4.5" cy="12" r="1.5" />
      <circle cx="11.5" cy="8" r="1.5" />
      <path d="M4.5 5.5v5M11.5 9.5V8H6" />
    </Frame>
  )
}

/** Circular refresh arrow. */
export function RefreshIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="M13.5 8a5.5 5.5 0 1 1-1.7-4" />
      <path d="M13.5 2.5V5H11" />
    </Frame>
  )
}

/** Disclosure chevron, rotated by CSS when open. */
export function ChevronDownIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="M4 6.5 8 10.5l4-4" />
    </Frame>
  )
}

/** Magnifier for the file filter. */
export function SearchIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3 3" />
    </Frame>
  )
}

/** Small cross for clearing the filter. */
export function CloseIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="m4.5 4.5 7 7m0-7-7 7" />
    </Frame>
  )
}

/** Clock: recent commits. */
export function HistoryIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.75V8l2.25 1.5" />
    </Frame>
  )
}

/** Check mark: clean tree, staged count, success notice. */
export function CheckIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="m3.5 8.25 3 3 6-6.5" />
    </Frame>
  )
}

/** Warning triangle: errors and stale state. */
export function WarningIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="M8 2.5 14 13H2L8 2.5Z" />
      <path d="M8 6.5v3M8 11.5h.01" />
    </Frame>
  )
}

/** Wrapped text lines: the diff wrap toggle. */
export function WrapIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="M2.5 4.5h11M2.5 8h8.5a2 2 0 1 1 0 4H8" />
      <path d="m9.5 10.5-1.5 1.5 1.5 1.5" />
    </Frame>
  )
}

/** Diff hunk / changes glyph. */
export function DiffIcon({ size = 16, className }: IconProps): JSX.Element {
  return (
    <Frame size={size} className={className}>
      <path d="M2.5 4h11M2.5 8h5m3 0h3M2.5 12h5" />
      <path d="M11 6.5v3M9.5 8h3" />
    </Frame>
  )
}
