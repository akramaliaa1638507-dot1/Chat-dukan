# MANIFEST db-seed-fix (do not commit this file)

Changed file (1):
- backend/src/modules/inventory/stock.concurrency.test.ts

What changed: the seed in the first test now runs in one transaction with app.actor_type = 'user',
because products and product_variants have the trigger require_human_actor (CD020).

Not run: no database here. Not built, not typechecked.
