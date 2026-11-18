# MANIFEST backend-fix-4 (do not commit this file)

Changed files (4):
- backend/src/modules/catalog/service.ts            (real bug: stray stub line 1 turned off the quantity checks)
- backend/src/modules/catalog/import-service.test.ts (test data: first Mug row needs a variant name)
- backend/src/routes/webhooks.test.ts                (path /v1/config -> /v1/config/countries)
- backend/src/routes/privacy.test.ts                 (use a registry the fake supports)

Not run: route tests (need express, supertest, jose). Not typechecked.
