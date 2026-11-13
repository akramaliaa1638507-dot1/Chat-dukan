# mobile

React Native with Expo (SDK 54 assumed), Expo Router, NativeWind 4 (Tailwind 3). Merchant daily-use app, built together with backend and web in every phase.

Phase 2: one screen that calls `GET /health` through `@chatdukan/shared`.
Phase 3: language switcher (English, Urdu with RTL via the `direction` style), country list from `GET /v1/config/countries`. The device language only suggests the UI language.
Phase 4A: sign-in, sign-up and sign-out with Supabase Auth. The session is stored in Expo SecureStore in chunks (`src/supabase-auth.ts`), and a signed-in panel calls `GET /v1/me`. Never tested on a device.

IMPORTANT: dependency versions here were written from memory without internet. After `pnpm install`, run `npx expo install --fix` inside `mobile/` and `npx expo-doctor` to align them with the Expo SDK, then commit the result.
Bundle ids (`com.example.chatdukan`) are placeholders; set the real ones when the company and product name are final.
Run: `pnpm --filter @chatdukan/mobile start` on a computer, or use an EAS build (see `eas.json`).
Phase 5: forgot password (the email link opens the WEB page `/auth/reset`; set `EXPO_PUBLIC_WEB_URL`), resend confirmation email, two-step verification (TOTP) with "open in authenticator app" and typed key, code screen, and `AccessGate`. Exception to the web-and-mobile rule, with reason: finishing the reset on the phone needs a deep link and a final app scheme (decided later).

## Phase 12: app shell
- `src/components/mobile-shell.tsx` (header, screen, bottom bar of places from the shared navigation model). Navigation is plain state, not a router. Use `start` and `end` styles, never left and right (a test checks). Never run on a device, see `CHANGES-phase-12.md`.

Tests: the phone app has no `test` script on purpose (a script that always passes hides problems). It is covered by `pnpm typecheck`, the `Mobile bundle` CI job (`expo export`), and the text guard tests in `shared` (`inbox/mobile-screens.guard.test.ts`, `rtl.guard.test.ts`, `navigation/nav.guard.test.ts`). Add jest-expo when the app has logic of its own.
