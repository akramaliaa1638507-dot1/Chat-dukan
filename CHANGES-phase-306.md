# Phase 306: CI fix for 305

Built: SQL moved to backend/src/modules/orders/repo.ts, fake repo updated, orders.guard.test.ts (routes) expects six.

Tested: guard test files run with a small stand-in for vitest (not vitest itself).

Not tested: real vitest, typecheck, the SQL on a database.
