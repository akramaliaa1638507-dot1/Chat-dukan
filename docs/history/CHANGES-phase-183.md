# Phase 183: Shopify rules (old 41 part 1)

Built: `backend/src/modules/shopify/{rules,rules.test}.ts`, `docs/17-shopify.md`. Changed: PROJECT-BRIEF.md. Moved: the phase 182 report to docs/history.
No migration, route, screen or wiring. Web and phone come in 187 and 188.

Tested: the 8 new tests, with a stand-in for vitest.
Not tested: real vitest, typecheck, lint, knip, any real Shopify payload.
Open: app type decision (docs/17); no real payload sample yet; currency of the store is not checked (185).
