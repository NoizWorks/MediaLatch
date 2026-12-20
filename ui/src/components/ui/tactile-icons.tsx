import type { SVGProps } from "react"
import { cn } from "@/lib/utils"

type IconProps = SVGProps<SVGSVGElement>

/**
 * Static MIT 1.5px stroke icons sourced from line-md (cyberalien/line-md) for Concept B — Tactile Instrument.
 * All SMIL animation tags are stripped; motion uses GPU CSS (transform, opacity) only.
 */
function icon(baseClass: string, children: React.ReactNode) {
  return function TactileIcon({ className, ...props }: IconProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={cn("lucide", baseClass, className)}
        {...props}
      >
        {children}
      </svg>
    )
  }
}

export const TactileDownload = icon("lucide-download", <>
  <path d="M12 4v10M12 14l4 -4M12 14l-4 -4" />
  <path d="M5 19h14" />
</>)

export const TactileSpinner = icon("lucide-loader-2", <>
  <circle cx="12" cy="12" r="9" strokeOpacity="0.22" />
  <path d="M12 3c4.97 0 9 4.03 9 9" />
</>)

export const TactileDone = icon("lucide-circle-check", <>
  <path d="M3 12c0 -4.97 4.03 -9 9 -9c4.97 0 9 4.03 9 9c0 4.97 -4.03 9 -9 9c-4.97 0 -9 -4.03 -9 -9Z" />
  <path d="M8 12l3 3l5 -5" />
</>)

export const TactileCheck = icon("lucide-check", <path d="M5 12l5 5l9 -9" />)

export const TactileCopy = icon("lucide-clipboard-copy", <>
  <path d="M12 3h7v18h-14v-18h7Z" />
  <path d="M14.5 3.5v3h-5v-3" />
</>)

export const TactileFolder = icon("lucide-folder", <>
  <path d="M12 7h8c0.55 0 1 0.45 1 1v10c0 0.55 -0.45 1 -1 1h-16c-0.55 0 -1 -0.45 -1 -1v-11Z" />
  <path d="M12 7h-9v-1c0 -0.55 0.45 -1 1 -1h6Z" />
</>)

export const TactileGallery = icon("lucide-layout-grid", <>
  <path d="M4 5.5c0 -.83 .67 -1.5 1.5 -1.5h3c.83 0 1.5 .67 1.5 1.5v3c0 .83 -.67 1.5 -1.5 1.5h-3c-.83 0 -1.5 -.67 -1.5 -1.5Z M14 5.5c0 -.83 .67 -1.5 1.5 -1.5h3c.83 0 1.5 .67 1.5 1.5v3c0 .83 -.67 1.5 -1.5 1.5h-3c-.83 0 -1.5 -.67 -1.5 -1.5Z" />
  <path d="M4 15.5c0 -.83 .67 -1.5 1.5 -1.5h3c.83 0 1.5 .67 1.5 1.5v3c0 .83 -.67 1.5 -1.5 1.5h-3c-.83 0 -1.5 -.67 -1.5 -1.5Z M14 15.5c0 -.83 .67 -1.5 1.5 -1.5h3c.83 0 1.5 .67 1.5 1.5v3c0 .83 -.67 1.5 -1.5 1.5h-3c-.83 0 -1.5 -.67 -1.5 -1.5Z" />
</>)

export const TactileList = icon("lucide-list", <>
  <path d="M4 6h0.01M8 6h12" />
  <path d="M4 12h0.01M8 12h12" />
  <path d="M4 18h0.01M8 18h12" />
</>)

export const TactileInfo = icon("lucide-info", <>
  <path d="M12 3c4.97 0 9 4.03 9 9c0 4.97 -4.03 9 -9 9c-4.97 0 -9 -4.03 -9 -9c0 -4.97 4.03 -9 9 -9Z" />
  <path d="M12 11v5.5M12 7.5v0.01" />
</>)

export const TactileAlert = icon("lucide-circle-alert", <>
  <path d="M12 3c4.97 0 9 4.03 9 9c0 4.97 -4.03 9 -9 9c-4.97 0 -9 -4.03 -9 -9c0 -4.97 4.03 -9 9 -9Z" />
  <path d="M12 7v6M12 17v0.01" />
</>)

export const TactileSettings = icon("lucide-settings", <>
  <path d="M12 9c1.66 0 3 1.34 3 3c0 1.66 -1.34 3 -3 3c-1.66 0 -3 -1.34 -3 -3c0 -1.66 1.34 -3 3 -3Z" />
  <path d="M15.24 6.37c0.41 0.23 0.8 0.51 1.14 0.83l2.63 -1.06l1.56 2.7l-2.22 1.75c0.1 0.45 0.15 0.93 0.15 1.41c0.01 0.47 -0.04 0.95 -0.15 1.4l2.23 1.75l-1.56 2.7l-2.63 -1.05c-0.34 0.31 -0.73 0.59 -1.15 0.83c-0.4 0.24 -0.84 0.44 -1.29 0.57l-0.4 2.81h-3.12l-0.41 -2.8c-0.44 -0.14 -0.88 -0.34 -1.3 -0.58c-0.41 -0.23 -0.8 -0.51 -1.14 -0.83l-2.63 1.06l-1.56 -2.7l2.22 -1.75c-0.1 -0.45 -0.15 -0.93 -0.15 -1.41c-0.01 -0.47 0.04 -0.95 0.15 -1.4l-2.23 -1.75l1.56 -2.7l2.63 1.05c0.34 -0.31 0.73 -0.59 1.15 -0.83c0.4 -0.24 0.84 -0.44 1.29 -0.57l0.4 -2.81h3.12l0.41 2.8c0.44 0.14 0.88 0.34 1.3 0.58Z" />
</>)

export const TactileTrash = icon("lucide-trash-2", <>
  <path d="M12 20h5c0.5 0 1 -0.5 1 -1v-14M12 20h-5c-0.5 0 -1 -0.5 -1 -1v-14" />
  <path d="M4 5h16M10 4h4M10 9v7M14 9v7" />
</>)

export const TactileRetry = icon("lucide-rotate-ccw", <>
  <path d="M12 6c3.31 0 6 2.69 6 6c0 3.31 -2.69 6 -6 6c-3.31 0 -6 -2.69 -6 -6v-2.5" />
  <path d="M6 9l-3 3M6 9l3 3" />
</>)

export const TactileSearch = icon("lucide-search", <>
  <path d="M10.76 13.24c-2.34 -2.34 -2.34 -6.14 0 -8.49c2.34 -2.34 6.14 -2.34 8.49 0c2.34 2.34 2.34 6.14 0 8.49c-2.34 2.34 -6.14 2.34 -8.49 0Z" />
  <path d="M10.5 13.5l-6.5 6.5" />
</>)

export const TactileChevron = icon("lucide-chevron-down", <path d="M12 15.5l-6 -6M12 15.5l6 -6" />)

export const TactileExternal = icon("lucide-external-link", <>
  <path d="M11 5h-6v14h14v-6" />
  <path d="M13 11l7 -7" />
  <path d="M21 3h-6M21 3v6" />
</>)

export const TactileClose = icon("lucide-x", <>
  <path d="M7 7l10 10M17 7l-10 10" />
</>)

export const TactileLink = icon("lucide-link", <path d="M13 6l2 -2c1 -1 3 -1 4 0l1 1c1 1 1 3 0 4l-5 5c-1 1 -3 1 -4 0M11 18l-2 2c-1 1 -3 1 -4 0l-1 -1c-1 -1 -1 -3 0 -4l5 -5c1 -1 3 -1 4 0" />)
