# MANIFEST: fix dead-letters replay

Changed files (1):
- backend/src/jobs/dead-letters.ts

Change: `replay` is now `async`, so a bad source or id rejects instead of throwing before the test can catch it.

Not built, not typechecked, tests not run.
Not for commit: this manifest file.
