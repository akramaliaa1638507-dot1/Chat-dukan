# MANIFEST-ci-fix-10.md (do not commit this file)

Not built, not typechecked: no installed packages here. Every fix comes from the error text of the CI log and the code around it. Typecheck of web, mobile and shared already passed; only backend had errors (24 lines, 8 causes).

Files (same path in the repo root):
1. backend/src/jobs/maintenance.ts: `page` gets the type string[] (circular inference, 3 errors).
2. backend/src/jobs/pg-boss-queue.ts: pg-boss 10 createQueue takes no retry/expiry options. createQueue(name) only; the expiry of each queue is kept in a Map and given to every send and schedule (retryLimit 0 also on schedule). Same behaviour as intended before.
3. backend/src/modules/ai/tools/registry.test.ts: missing import of the type ToolDefinition.
4. backend/src/modules/catalog/service.ts: checkQuantityRules was re-exported but never imported for use; now imported.
5. shared/src/catalog/attributes.ts: AttributeConstraints gets an index signature (the response schema uses passthrough, so extra keys are allowed). Fixes the category type mismatch (service.ts line 304).
6. backend/src/modules/customers/service.test.ts: the test address has country_code "PK" as const (7 errors, one cause).
7. backend/src/routes/webhooks.test.ts: makeApp takes Partial<Policies> instead of the literal-number type of the defaults (5 errors, one cause).
8. backend/src/routes/whatsapp-templates.ts: issue path type PropertyKey[] (2 errors, one cause).

Warning: file 5 is in shared, so shared must rebuild (CI does it). Files 2 and 5 change types of real code; if the type error moves, send the log.
Commit message: fix(backend): typecheck errors
