# CHANGES: Phase 12, dashboard shell, navigation, RTL (W M)

Status: WRITTEN, not built, not typechecked with the real toolchain, nothing ever rendered in a browser or on a phone. Same state as phases 2 to 11 (no internet in the sandbox). No backend or database change in this phase.

Dependency check: phase 12 needs the access gate (5), shops (4B), settings, privacy and the wizard panels (9 to 11). All are in the ZIP.

## 1. What was built
Shared: one navigation model (`shared/src/navigation/nav.ts`) for web and mobile: ten places (home, conversations, orders, products, customers, payments, team, settings, privacy, account), each with path, permission, platform, `available` and `duringSetup`; `visibleNavItems` (shows only built places the person may use; during setup only home and account) and `activeNavKey`. English and Urdu `nav` strings.
Web: `/dashboard` area with a layout that needs a signed-in person and the server's access check; `AppShell` (menu at the start edge on wide screens, drawer on narrow ones, skip link, labelled nav, `aria-current`, `aria-expanded`, Escape closes the drawer, shop name, sign out); pages home (shop list), settings, privacy, account (account, second factor, language); the setup wizard replaces the page while the shop is in setup; a typed address for a place the person may not use goes back to home. The start page sends signed-in people to the dashboard. `AccessGate` now wraps its children instead of drawing the panels.
Mobile: `MobileShell` (header with shop name and sign out, the screen, a bottom bar of places from the same list), `AccessGate` wraps children, the start screen shows the shell for signed-in people.
RTL: the layout uses start and end only. A guard test reads the web and mobile source and fails on physical left and right (Tailwind classes and React Native style props; marker `rtl-ok` for justified exceptions). Existing code already passed it (no violations found).
Guards: every available menu entry must have its web page and its mobile case, and no page may exist for a place that is not available yet.
Docs: docs/02 section 29, READMEs, brief (row 12, assumption 25, items 94 to 100, log). Phase 11 report moved to `docs/history/`.
Mobile and web both done; backend: none by design.
No new dependency.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`; not in the ZIP):
1. New and passed (58): navigation model 12, screen-existence guard 8, RTL guard 38 (one per source file plus a check that the guard catches the usual mistakes).
2. Mutation check: a planted `ml-4 text-left` in a web file made the RTL guard fail, as it should; removed again.
3. Re-run and passed: the translation parity test and every earlier runnable test is unaffected (no backend change).
4. NOT typechecked: the new web and mobile files, the refactored gates, the Next.js pages. NOT built.

## 3. NOT run or verified
- Everything visual: the shell, the drawer, the redirects, the Next.js app router behavior (`next/link`, `usePathname`, `router.replace`), the mobile shell, the bottom bar, in both languages, on a browser and on a phone. No screen reader or keyboard-only test.
- RTL look on real screens (web Urdu, Android, iPhone): the guard only checks source text.
- Not built: Urdu font choice and typography, search, notifications bell, breadcrumbs, shop switcher in the header, user menu, per-page browser titles, a router on mobile.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 9 never applied, CI never reported, web and mobile never opened.
2. URDU FONT: not decided (brief item 96). Pick and test one before the first merchant.
3. Mobile navigation is state, not a router (item 97): fine for now, needed for push-notification deep links later.
4. The start page still shows the phase 3 demo country list and health line (item 98).
5. Confirm the defaults in brief assumption 25 (unbuilt places hidden, no shop switcher in the header, language switcher on the account page).
6. Still open from earlier phases: item 24 team decision (recommendation: phase 11A), master key backup (item 49), `TRUST_PROXY_HOPS` (item 58), SQL suites not in CI (item 65), terms texts (item 84), Urdu strings review.

Phase 12 complete. Write next for phase 13.
