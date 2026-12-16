# Design System

Status: **built** (`src/app/globals.css`, `src/components/**`). Every component and state can be
seen at `/design` in development (ADR-013).

## Principles

- **Calm and institutional.** Deep navy for authority, teal for progress and confirmation, neutral
  greys for everything else. Colour carries meaning (status), never decoration.
- **No AI-dashboard tropes.** No gradients on surfaces, no glassmorphism, no emoji icons, no giant
  headings. The one serif (display) is reserved for marketing and onboarding headlines.
- **Honest states.** Every async surface has loading, empty, error and success states. A metric whose
  backend doesn't exist renders "Not live yet", never a fake zero. Sample data appears only in the
  dev gallery, labelled.
- **Touch first.** Primary actions are 48 px tall (`size="lg"`) on mobile; inputs are 44 px; tap
  targets in navigation are ≥ 44 px.

## Tokens (`@theme` in globals.css)

| Group | Tokens |
|---|---|
| Palettes | `navy-50…950` (brand, `navy-900` #0d1d3a), `teal-50…900` (accent, `teal-600` #0c7766), `gray-0…900` |
| Semantic surfaces | `canvas` (page), `surface`, `surface-muted`, `surface-sunken` |
| Ink | `ink`, `ink-secondary`, `ink-tertiary`, `ink-inverse` |
| Lines | `line`, `line-strong` |
| Roles | `brand`, `brand-hover`, `brand-soft`, `accent`, `accent-hover`, `accent-soft`, `focus` |
| Status | `info`, `success`, `warning`, `danger`, `pending`, each with `-soft` (fill) and `-line` (border) |
| Radius | `xs`–`2xl` (controls `md`, cards `xl`, panels `2xl`) |
| Shadow | `xs`–`lg`, `focus` (3 px teal ring used by every focusable control) |
| Type | `--font-sans` Geist, `--font-mono` Geist Mono (addresses, references), `--font-display` Source Serif 4 |

Motion: framer-motion for state crossfades (180 ms) and reveals; a global
`prefers-reduced-motion` rule shortens CSS animations, and components check `useReducedMotion`.

## Typography scale

| Use | Style |
|---|---|
| Landing headline | display serif, 36 → 48 px, 600 |
| Section headline | display serif, 28–32 px |
| Page title (portals) | sans 24–26 px, 600 |
| Card title | 15 px, 600 |
| Body | 15 px (16 px landing intro), `ink-secondary` for supporting copy |
| Caption / meta | 12 px `ink-tertiary`; `text-2xs` (11 px) for overlines and tab labels |

## Components

| Area | Components |
|---|---|
| `ui/` | `Button`, `ButtonLink`, `IconButton` (primary, accent, secondary, ghost, danger, link; sm/md/lg; loading), `Badge` (8 tones, dot), `Card` (+ header/body/footer), `Alert` (4 tones, live region), `Dialog` and `Drawer` (native `<dialog>`: focus trap, Escape, backdrop), `DropdownMenu` (WAI-ARIA menu), `Toast` (aria-live), `SearchField`, `Skeleton`, `PageSkeleton`, `Spinner`, `EmptyState` |
| `forms/` | `Field` (label, hint, error, required/optional, visually hidden label), `Input`, `Textarea`, `Select`, `Checkbox`, `describedBy` |
| `tables/` | `DataTable` (a real table from `md`, stacked cards below: no horizontal scroll), `Pagination` |
| `feedback/` | `StatePanel`, `ErrorBoundary`, `RouteError` (used by every `error.tsx`) |
| `brand/` | `LogoMark`, `Logo`, `ProductPreview` (labelled illustration) |
| `wallet/` | `WalletProvider`, `WalletFlowPanel`, `LoginFlow`, `WalletGuard`, `WalletMenu`, `WalletAvatar` (identicon), `CopyAddress`, `NetworkBadge` |
| `onboarding/` | `OnboardingStepsRail`, `OnboardingStepsBar`, `OnboardingFlow`, verification forms |
| `navigation/` | `SiteHeader` (mobile drawer), `SiteFooter`, `PortalChrome` (sidebar, top bar, drawer, student bottom bar) |
| `layout/` | `AuthShell`, `PortalFrame`, `PageHeader`, `FeaturePage` |
| `dashboard/` | `StatCard` / `StatGrid`, `ActivityFeed`, `FeaturePending`, student/staff/admin dashboards (presentational, data via props) |

## Responsive rules

Checked at 360, 390, 430, 768, 1024, 1366 and 1440 px: no horizontal overflow on any public page,
the gallery or the three portal previews.

- Public header collapses to a drawer below `md`.
- Sign-in and onboarding: a navy step rail at `lg`+, a compact 6-segment progress bar below.
- Student portal: sidebar at `lg`+, a fixed bottom tab bar (Home, Services, Requests, Queue,
  Appointments) below, with safe-area padding.
- Staff and admin portals: a sidebar that collapses to icons at `lg`+ (state persisted per browser),
  a left drawer below.
- Stat grids: 2 columns on phones, 4 (admin: 3 → 6) on desktop. Tables become stacked cards below `md`.

## Accessibility

Skip link; landmarks (`header`, `nav` with labels, `main#main`); `aria-current` on navigation and
steps; visible focus ring on every control; form errors linked via `aria-describedby` and focus moved
to the first invalid field; live regions for wallet state changes and toasts. axe-core (WCAG 2.1
A/AA) runs in the component tests for every wallet state and the onboarding forms. Colour contrast
can't be computed in jsdom; the palette was chosen for AA on body text and is due for a browser audit
in Prompt 10.
