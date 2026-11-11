# CHANGES phase 2

## 1. What was built
- Root tooling: pnpm workspaces, Turborepo, strict TypeScript base, ESLint flat config, Prettier, Gitleaks config, Dependabot, GitHub Actions CI (lint, typecheck, test, build, secret scan).
- `shared/`: Zod schemas (health, problem+json), one typed API client, TanStack Query hooks (separate entry `@chatdukan/shared/hooks`), product name constant, 3 unit tests.
- `backend/`: Express 5 `/health`, problem+json errors, server-made request id, Helmet, CORS allow-list, Pino, validated config, graceful shutdown, 4 tests.
- `frontend/`: Next.js page that calls `/health` through `shared/`.
- `mobile/`: Expo Router and NativeWind screen that calls `/health` through `shared/`, `eas.json`.
- Docs fixed for the mobile decision (brief 3.10, 7.1, phase table, docs/04), new mobile section 18 in docs/02, README with GitHub settings.

## 2. What was tested
- Nothing was run. Checked only by reading: JSON validity of package files, relative import extensions, env variable access style.

## 3. What was NOT tested
- Not installed, built, typechecked, linted or run. All dependency versions are from memory.
- Not verified: Expo SDK 54 with NativeWind 4, Reanimated 4 and worklets versions; Next 16 with the shared package; `node-linker=hoisted` need; Metro monorepo detection; mobile typecheck of `process.env`.
- Prettier was not run, so `format:check` is NOT in CI yet.
- The mobile app was never opened. No device or Expo Go check.

## 4. Problems still open
- First CI run will probably fail somewhere. Send the error; I will name the file first, then give the fixed file.
- No lockfile yet (see README).
- Product name is also in `mobile/app.json` and bundle ids are placeholders (app.json is static; phase 3 moves it to a config file).
- Owner's computer question is unanswered (brief section 9, item 11).
- Branch protection must be set by the owner in GitHub.
