# MediaLatch Design System — Concept B (Tactile Instrument)

Operate-mode interface for the MediaLatch browser extension (full page `options.html`, toolbar `popup.html`, and in-page notices). Scanability, truthful state, tactile precision, and unobstructed media come first.

## 1. Refinement Authority & Hard Rules

- **Preserve Brand & Themes**: Keep the MediaLatch mark (`icons/source.svg`), mesh ribbon backdrop, and 4 themes (`obsidian`, `sakura`, `dark`, `light`; legacy `violet`/`blue` → `obsidian`, `red` → `sakura`).
- **Tactile Instrument Materials**: Three-level tonal surface depth (`canvas → surface → elevated/popover`), sculpted top specular rim highlights (`inset 0 1px 0 var(--rim-top)`), subtle inner control rims (`--rim-inner`), framed media rims (`--media-rim`), and soft layered shadows (`--shadow-sm`, `--shadow-md`, `--float-shadow`). Strictly **no `backdrop-filter: blur()`** inside scrolling lists or cards.
- **Proactive UI Polish**: Within an assigned component, independently fix spacing, alignment, typography hierarchy, responsive wrapping (especially in Russian and CJK/long locales), and redundant controls at their CSS/JSX source.
- **Max 2 Structural Borders**: Never nest more than two bordered card containers. Rows inside groups use hairline dividers (`1px`), not nested card frames.
- **No Container Focus Flashing**: Cards, panels, and list wrappers never change background on `:focus`, `:focus-visible`, or `:focus-within`. Keep focus styling on the interactive button/input.
- **No Left-Only Stripes on Rounded Cards**: Never attach a left-only vertical border to a rounded card (`border-radius > 0`). Use a uniform `1px solid` perimeter border for error/status cards. Expanded tree children inside flat lists use `border-radius: 0`.
- **Popup Viewport Rules**: Popup is `424×540px` with a flush square root (`border-radius: 0`, no outer clip/border). Use `@container quick-viewport` instead of `@media` width queries inside Popup to prevent Chromium autosize recalculation loops.
- **Mandatory Rendered Geometry Check**: Before completing any UI task, verify rendered layout in Chromium/Playwright at `1440px`, `390px`, and `424px` (Popup) in both **EN** and **RU** (plus long locales `es`, `pt-BR`, `ja`). Check `scrollWidth > clientWidth`, verify zero text/badge overlap, and confirm equal card heights across grid rows.

## 2. Theme Tokens, Iconography & Typography (`ui/src/index.css`)

All themes must pass `test_ux_ui.js` section 30 contrast checks (body `>= 7:1`, secondary `>= 4.5:1`, status/focus `>= 4.5:1` / `3:1`).

| Token | Obsidian (Default) | Purpose |
| --- | --- | --- |
| `--background` | `#09090b` | Page canvas with restrained crimson ambient glow |
| `--surface-from` / `--surface-to` | `#17171b` / `#131316` | Primary tactile panels (`.ml-surface`) |
| `--popover` | `#1e1e24` | Elevated popovers, menus, and toasts |
| `--surface-edge` / `--rim-top` | `rgb(255 255 255 / 0.08)` / `0.11` | Panel hairline border and top specular highlight |
| `--sub-from` / `--sub-to` / `--line-strong` | `#202026` / `#1a1a1f` / `#32323a` | Recessed rows, tiles, inputs (`.ml-sub`) |
| `--rim-inner` / `--media-rim` | `rgb(255 255 255 / 0.055)` / `0.10` | Inner control rim and framed thumbnail edge |
| `--select-bg` / `--select-edge` | `#302229` / `rgb(251 113 139 / 0.48)` | Active nav, selected pills/options (`.ml-selected`) |
| `--primary` / `--primary-from..to` | `#df1647` / `#df1647` → `#c5143d` | Primary capsule action buttons |
| `--bar-from..to` / `--track` | `#e11d48` → `#fb718b` / `#27272e` | Progress & metric rails (`.ml-bar`, `.ml-track`) |
| `--foreground` / `--muted-foreground` | `#f4f4f5` / `#a8a8b3` | Primary & secondary text |
| `--success` / `--warning` / `--danger` | `#45d6a0` / `#fbbf24` / `#ffb4b4` | Semantic status (always paired with text/icon) |
| `--ring` | `#fb718b` | Focus accents & active icons |

- **Sakura Theme**: Warm bark surfaces (`#171115` → `#22191f` → `#2a1f27`), dusty pink actions (`#e9bacb`), celadon success/video (`#bae9bf`), pale rose text (`#f8edf2`, muted `#d6c0cc`).
- **Dark (Graphite) Theme**: Neutral charcoal layers (`#08080a` → `#121215` → `#1e1e24`), inverse light primary (`#ececef`), calm blue focus (`#a5c8ff`).
- **Light Theme**: Lavender-grey canvas (`#f3f2f8`), crisp white panels (`#ffffff` → `#faf9fd`), deep violet ink actions (`#5b21b6`, ring `#5b2bd1`).
- **Radii & Geometry**: Panels `16px`, Popup site groups and Gallery cards `14px`, framed thumbnails `10px`, inputs/selects `10px` (`--radius`), capsule controls (buttons, search inputs, segmented tracks, row icon actions, chips, badges) `9999px` (`rounded-full`). Spacing scale: `4 / 8 / 12 / 16 / 20 / 24 / 32px`.
- **Iconography (`1.5px` stroke, zero SMIL)**: Static MIT `line-md` SVG geometry (`ui/src/components/ui/tactile-icons.tsx`) and Lucide icons normalized globally to `stroke-width: 1.5`. Zero `<animate>`, `<animateTransform>`, or `<set>` SMIL tags; spinner rotation and state transitions run strictly via GPU CSS (`transform`, `opacity`).
- **Typography**. Use `Segoe UI Variable`, then `system-ui`. Use slightly tighter display tracking (`-0.02em` for the `24/30px` semibold section title) and `letter-spacing: 0` for ordinary text. Keep descriptions `14/20px`, muted and `<=72ch`, panel titles `15/20px` semibold, body and controls `13–14px`, and compact pills and timestamps `11–12px`.
- **Stable digits**. Apply `font-variant-numeric: tabular-nums` to dynamic counts, progress values, sizes and timers, as well as durations and dates. Reserve monospace for error codes, IDs and timestamps. Use foreground names with muted extensions and omit redundant file badges.
- **Radix and shadcn**. Style every new dialog or control with semantic tokens for Obsidian, Sakura, Dark and Light before shipping.
- **Contrast and locales**. For token and typography changes, check OKLCH or Radix color ramps against the contrast targets above in all four themes. Verify Cyrillic glyph coverage and CJK line breaks across EN, RU, JA, ZH-CN, KO, ES and PT-BR. Keep Russian labels readable beside inputs and vector locale flags at `22×16`.
- **Raster banners**. Apply 2–4% dither or noise to dark gradients in generated promotional banners to reduce banding.

## 3. Layout & Component Contracts

### Shell & Navigation
- **Header**: Sticky from `768px` (`--app-header-height` via ResizeObserver + `16px` scroll offset). Sculpted top-rim bar containing brand mark, capsule version pill (opens `#about`), centered capsule global queue search (`#globalSearch`), Theme menu, Language menu, and circular About button.
- **Sidebar (`>=768px`)**: `232px` wide sticky left panel with Workspace (`Overview`, `Downloads`, `Posts & Drafts`), Preferences (`Saving & Storage`, `Link previews`, `Notifications`), and System (`Updates`, `Debug`). Below `<768px`, collapses into a horizontal scrolling capsule tab strip.
- **Saved Volume & Cloud Card**: Portaled below the sidebar navigation on `>=768px` (and shown once in Overview below `768px`). Displays known saved bytes, file-count proportion strip, and active cloud quota with a keyboard-accessible provider popover.

### Downloads (List & Gallery Views)
- **Filter Tray**: Overview and Downloads share the search field in the header. Keep the Downloads filters on one row when space allows, styled as capsule segmented tracks (`All / Img / Vid`, `Site / Timeline`, `List / Gallery`, `3× / 4× / 5×`). Hide the `3× / 4× / 5×` grid column switcher when in `List` view and on narrow viewports (`<768px`).
- **Site & Album Group Headers**: Display site mark, domain, latest timestamp, known byte total, true file count, and up to 3 collapsed stacked mini-previews (`22×22px`, `6px` radius, `-6px` overlap) on collapsed site groups and collapsed album batches (`BatchSummary`).
- **List View**: Flat rows with framed `44×44px` previews (`10px` radius, `--media-rim`, `object-fit: cover`, centered play icon on videos, format tile fallback on missing GIFs). Filename uses single-line middle ellipsis with muted extension; completed rows show `@author` pill + file size on one non-wrapping line. Circular row action buttons stay always visible, softly dimmed at rest (`opacity: 0.78`) and stepping to `1` on row `:hover` / `:focus-within`. Do not repeat default destination folder pills on every row. Failed rows include an inline `↻ Retry` action.
- **Gallery View**:
  - **Strict Equal Row Height**: Every card in a grid row (completed image/video, album, or failed item) MUST render at the exact same total height (`14px` sculpted `.ml-surface` frame, subtle `-1px` hover lift under full motion).
  - **16:10 Media Preview**: `width: 100%; height: 100%; object-fit: cover; background: #120f18;` (no white letterboxing). Keep the preview area **100% unobstructed**: only top-left site badge (no folder icon on the image badge), bottom-left format/size badge (`GIF · 8.5 MB`), top-right album position (`1/5`), and centered `▶` play button for videos. **Never render floating dark action toolbars over the preview image.**
  - **Actionable Error Cards in Gallery**: Render the warning icon, failure title, `SEEK_TIMEOUT` code pill, and an explicit **`↻ Retry` + `🔗 Source` button group inside the 16:10 preview box** so the card height never stretches below neighboring cards. Frame the card with a uniform `1px solid rgba(225, 29, 72, 0.45)` border.
  - **2-Row Card Footer**:
    - *Row 1*: Single-line middle-truncated filename on the left (`flex: 1; min-width: 0`) and save time (`tabular-nums`) on the right.
    - *Row 2*: The author, failed status or destination fallback sits on the left. Compact circular actions stay on the right on a single line.
- **File Info Popover**: Sculpted elevated surface (`--popover`, `--rim-top`, `--float-shadow`) with directional GPU entry (`110–165 ms`), six-field structured metadata (3-column `Type / Size / State` facts grid + 3 detail rows), and circular copy/close controls.

### Toolbar Popup

- The native action document stays at 424 × 540 CSS pixels. Set its width and height in the shell before React mounts. Use the `quick-viewport` container query for compact controls and scroll only the queue. Sculpted header with capsule actions, capsule search & `All / Img / Vid` track, `14px` site group cards, `44×44` framed previews, `22×22` `-6px` collapsed album mini-previews, always-visible circular row actions (`0.78 → 1`), and capsule footer buttons.

### Posts & Drafts

- Preserve the compact three-column workspace (Drafts & Presets rail, Composer editor, Sticky live preview + attached media filmstrip). Apply Concept B sculpted panels (`--rim-top`, `--shadow-md`), capsule Delivery mode / Views / Preset toggles, and keep the additional options in one three-column row from `sm` up, stacking on narrow screens.

### Motion and keyboard focus (120 FPS)

- Keep hitboxes and icon positions stable on hover, focus and press. Tactile press feedback (`:active { transform: scale(0.97); }`) and segmented/tab indicator glides (`translate3d` + `scaleX` with `transform-origin: left center`, zero `width` animation) run strictly on the GPU compositor within `110–170 ms` and are gated inside `@scope (:root:is([data-motion="full"]...))` so `uiMotion=reduced` and `prefers-reduced-motion` suppress all motion cleanly.
- Forbid `transition: all`, `:has(...) *`, and `backdrop-filter: blur()` in scroll containers. Universal selectors in authored styles are limited to the reduced-motion reset and the direct children of the Popup routing status during its content swap. Keep `@scope <= 3` and `:has() <= 22`.
- The persistent action label keeps its existing 180 ms opacity and transform effect. Apply the same reduced-motion gating as the other controls.
- Let the dialog and its host fade together. Restore focus when the host is removed.
- Place a visible focus outline outside filled actions. Keep inset outlines for clipped items where the outline can contrast with the item surface.
