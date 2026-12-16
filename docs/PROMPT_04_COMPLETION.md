# Prompt 04 Completion Report: Light / Dark / System theme

CampusFlow now has a three-mode theme system (Light, Dark, System). Light is
the default so the existing appearance is preserved; the brand identity
(institutional navy, teal/emerald accent, spacious layout, typography) is
unchanged.

## Verification

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run lint` | Pass, 0 problems |
| `npm run test` | **143 passed, 0 failed** (141 before + 2 new ModeToggle tests) |
| `npm run build` | Pass, every route compiles |
| Browser console on landing (light & dark) and portals (dark) | No errors, no hydration warnings |

Manual walkthrough on `next dev` (Turbopack): Light → Dark → System → Light,
refresh persistence (localStorage key `campusflow.theme`), the public site, the
student dashboard, the staff dashboard, mobile drawer and the portal sidebar.

## Installed dependency

- `next-themes@^0.4.6`, picked because it's the standard with Next.js
  (official shadcn/ui and Tailwind guides) and already injects an inline
  pre-paint script that prevents the flash of the wrong theme on reload.

## Files changed

### New
- `src/components/ui/mode-toggle.tsx` — compact icon trigger (Sun in light,
  Moon in dark) opening a dropdown with Light, Dark, System. Uses the existing
  `DropdownMenu` so the WAI-ARIA keyboard behaviour (Enter/Space/Arrow/Esc/Tab)
  is identical to the other menus. Uses `useSyncExternalStore` as the
  "has mounted" signal — returning `false` on the server and `true` after
  mount — so the first client render matches the server HTML (no hydration
  mismatch). The trigger's accessible name includes the current choice.
- `src/components/ui/mode-toggle.test.tsx` — covers switching between the
  three modes and persistence via the shared storage key.
- `docs/screenshots/*.jpg` — the four required screenshots.

### Edited
- `src/app/layout.tsx` — `suppressHydrationWarning` on `<html>` (per
  next-themes docs; needed because the pre-paint script mutates the class).
- `src/components/providers.tsx` — `<ThemeProvider attribute="class"
  defaultTheme="light" enableSystem disableTransitionOnChange
  storageKey="campusflow.theme">` wrapping Toast + Wallet.
- `src/app/globals.css` — `@custom-variant dark (&:where(.dark, .dark *))`
  (Tailwind v4 class-mode variant), a complete `.dark { … }` block redefining
  every semantic token (canvas, surface, surface-muted/sunken, ink,
  ink-secondary/tertiary/inverse, line, line-strong, brand, brand-hover,
  brand-soft, accent, accent-hover, accent-soft, focus) plus every status
  colour (info / success / warning / danger / pending with soft and line
  variants), `color-scheme` on both modes, dark elevation shadows, and a
  translucent dark `::selection` and dialog backdrop. Only five palette steps
  that act as "soft surfaces" in light mode are remapped in `.dark`
  (`navy-50`, `navy-100`, `gray-50`/`100`/`200`, `teal-50`/`100`); darker
  steps are left alone and the handful of sites that use them get a `dark:`
  override, so deliberately dark surfaces (hero pill, auth shell) look the
  same in both themes.
- `src/components/navigation/site-header.tsx` — `<ModeToggle />` next to Sign
  in on desktop, and an Appearance row with `<ModeToggle />` at the top of
  the mobile drawer.
- `src/components/navigation/portal-chrome.tsx` — `<ModeToggle />` in the
  header of every portal (student, staff, admin) and also present in the
  design-gallery previews.
- Component dark overrides (added `dark:` variants at the point of use for
  text and emphasis colours on soft backgrounds): `src/app/(public)/page.tsx`,
  `src/app/(public)/verify/page.tsx`,
  `src/app/(public)/verify/[reference]/page.tsx`,
  `src/components/brand/logo.tsx`, `src/components/brand/product-preview.tsx`,
  `src/components/dashboard/{stat-card,activity-feed,feature-pending,student-dashboard}.tsx`,
  `src/components/feedback/error-state.tsx`,
  `src/components/layout/page-header.tsx`,
  `src/components/navigation/site-footer.tsx`,
  `src/components/onboarding/onboarding-flow.tsx`,
  `src/components/ui/{badge,empty-state}.tsx`,
  `src/components/wallet/wallet-flow-panel.tsx`.

The `package.json`/`package-lock.json` entries for `next-themes` are the only
dependency change. No existing functionality was replaced.

## Design direction

Dark mode is not a black inversion:

- Canvas `#060d1c`, surface `#0d1a30`, surface-muted `#112239`, sunken
  `#080f20` — a deep institutional navy, with subtle layered surfaces visible
  against each other.
- Text: ink `#eef2f8`, secondary `#b4c0d4`, tertiary `#8291ac` — strong
  contrast, with clear hierarchy.
- Lines are translucent white (`rgb(255 255 255 / 0.08)` / `/ 0.16`).
- Accent stays teal (`teal-400` / `teal-300` on hover) with a translucent
  teal "soft" (`rgb(21 143 123 / 0.16)`). The primary button becomes a white
  button with navy text, which reads well on dark navy.
- Shadows are more opaque than in light mode, as a dark surface needs it.
- Status badges (info / success / warning / danger / pending) use translucent
  fills so coloured chips sit well on the dark canvas without glowing.
- The hero illustration's inner card, queue progress bar, step markers and
  logo mark all have dark variants; the mark's navy square and teal node stay
  the same on both themes (brand).

## Accessibility and performance

- The toggle is a real `<button>` with `aria-haspopup="menu"`, expanded and
  controls attributes (via `DropdownMenu`). Its accessible name includes the
  current choice (`"Change theme (Light)"` / `"(Dark)"` / `"(System)"`), so
  an icon-only control still announces what it does and what it is set to.
- Full keyboard: Enter/Space/ArrowDown opens, Arrow/Home/End move, Escape
  and Tab close, focus returns to the trigger.
- Focus ring is `--shadow-focus` in both themes, re-tuned for the dark
  background.
- `disableTransitionOnChange` on the provider prevents a sweeping colour
  transition when the theme changes (and the pre-paint script prevents a
  flash on reload).
- `@media (prefers-reduced-motion: reduce)` was already honoured; theme
  switching doesn't introduce new motion.
- The toggle lives in the chrome, so switching theme changes a single CSS
  class on `<html>` — the component tree does not re-render per toggle beyond
  the toggle itself.

## Known limitations

- The design gallery (`/design`) is development-only and still uses many
  explicit palette classes (the gallery itself demonstrates them). Dark
  backgrounds there are intentional.
- The hero's background grid, the auth shell and the onboarding steps panel
  are intentionally dark in both themes; they match the dark palette now.
- A few staff/admin pages that aren't built yet still show their "Coming soon"
  placeholders. Those placeholders are theme-aware; nothing is a white box in
  dark mode.
- Session-change tests for the mode toggle are the only tests in Prompt 04;
  the broader portal pages are covered by the existing suite, which still
  passes.
