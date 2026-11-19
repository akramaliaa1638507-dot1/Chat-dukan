# MANIFEST-ci-fix-9.md (do not commit this file)

Not run: I have no database and no installed packages here. A tsc run with the dependencies missing showed no error in this file except the missing node types (an artefact of my box).

Files (same path in the repo root):
1. backend/src/modules/inventory/stock.concurrency.test.ts

What the CI log showed: the SQL checks and the shared build now PASS. This step ("Backend tests that need the database") ran for the first time and 3 tests failed from ONE cause.
Cause: the test seeds its rows (product, variant, stock level, movement) straight through the pool with no signed-in person in the context. The products table refuses any other actor (CD020, "only a human-authenticated request may change products"). The other 2 failures only followed (no variant existed: "variant is not available for sale", nothing to expire). Migration and backend code are not changed; the guard is right.
Fix: a small helper asUser() runs the four seed inserts in one transaction with app.user_id, app.shop_id and app.actor_type = 'user' set. The stock operations themselves still run through inTx as before.

Warning: if the seed works, the race tests themselves run for the first time (they were written without a database). They can show a real error in the stock code. Send the log.
Commit message: fix(ci): concurrency test seeds as a signed-in person
