# frontend

Next.js (App Router) web app: merchant dashboard, admin panel, public catalog page. Tailwind CSS 3 (same major as the mobile app's NativeWind). shadcn/ui arrives with the first real screens.

Phase 2: one page that calls `GET /health` through `@chatdukan/shared`.
Phase 3: language switcher (English, Urdu with RTL: `<html dir>` follows the language; use logical Tailwind classes such as `ms-`, `ps-`, `text-start`), country list from `GET /v1/config/countries`.
Phase 4A: sign-in, sign-up and sign-out with Supabase Auth (`lib/supabase-auth.ts` is the web adapter for the shared `AuthProvider`), and a signed-in panel that calls `GET /v1/me`.
Run: `pnpm --filter @chatdukan/web dev` (set `NEXT_PUBLIC_API_URL`, see `.env.example`).
Phase 5: forgot password, resend confirmation email, set-new-password page `/auth/reset`, two-step verification (TOTP) panel and code screen, and `AccessGate` (shops are not shown until `GET /v1/me/security` says open). Add `<web address>/auth/reset` to the Supabase redirect URLs.

## Phase 12: dashboard shell
- `app/dashboard/*` (layout with the access gate, pages), `app/app-shell.tsx` (menu, drawer, skip link). The menu comes from `shared/src/navigation/nav.ts`. A new screen = a page under `app/dashboard/` plus `available: true` on its line (a guard test checks). Use `start` and `end`, never `left` and `right` (a test checks). Never built or run, see `CHANGES-phase-12.md`.
