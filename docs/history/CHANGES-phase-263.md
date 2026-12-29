# Phase 263: offline type check of web, phone and shared

No new feature. No code change. No migration.

## 1. Built
Nothing in the product. Temporary stand-ins for the outside libraries were written to run `tsc` and are not part of the project.

## 2. Tested
- `tsc` 6.0.3 on `frontend/app`, `frontend/lib`, `mobile/app`, `mobile/src` and the `shared` code they import.
- No type error that could be traced to the project code. Left over: implicit `any` messages (library and zod types were `any`) and one `safeParse` message in `shared/src/api/client.ts`, caused by the zod stand-in.
- One suspected error in both product screens was a stand-in mistake (query states were not modelled as the real library does). No change was kept.

## 3. NOT tested
- Real library types. In particular every zod type was `any`, so wrong field names and many null cases are NOT checked.
- The project's TypeScript 5.9, `next build`, Expo bundle, lint, vitest, migrations, SQL tests, CI.

## 4. Open problems
1. The code is still not proven. CI is needed (docs/07). More offline checks add very little.
2. Section 8 of the brief has stale "Pending" rows (for example 39A and 55), so it cannot be used alone to pick the next phase.
