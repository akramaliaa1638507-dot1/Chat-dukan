# MANIFEST-ci-fix-12.md (do not commit this file)

Not run: no installed packages here.

Files (same path in the repo root):
1. backend/src/routes/privacy.test.ts

The last failing test (1 of 1210): the export must list two parts, "consent" and "webhook_events". Last time I registered only the consent handler in the route test. Now the provider-event handler is registered too (the fake database knows its SQL). Same file as ci-fix-11, so it replaces that one.

Commit message: fix(backend): privacy route test registers the provider-event handler
