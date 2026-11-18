# MANIFEST: fix auth config test

Changed files (1):
- backend/src/auth/auth.test.ts

Change: the "production config should not throw" case now also passes SECRETS_KEYS and SECRETS_ACTIVE_KEY, because config.ts now requires them in production.

Checked locally: the real config.ts logic (bundled with esbuild, stubbed country check, zod 3 instead of 4) throws without the keys and does not throw with them.
Not run: the full vitest suite, typecheck.
Not for commit: this manifest file.
