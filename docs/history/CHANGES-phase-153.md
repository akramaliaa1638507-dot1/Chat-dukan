# Phase 153 (old name 55, part 4): security review and agent red-team checklist
No migration, no change to the app code. This finishes old phase 55. NOT run: vitest, typecheck, lint, any SQL. The scan itself was run here (no findings) and was shown to catch a bad sample.

New:
- scripts/security-scan.mjs (run: `pnpm security:scan`)
- backend/src/security-scan.guard.test.ts (scan must be clean; the 13 registered agent tools; the cited paths exist; every red-team case marked not run)
- docs/08-security-review.md, docs/09-agent-red-team-checklist.md
Changed:
- package.json (script security:scan), docs/README.md, docs/05-ai-and-autonomous-systems.md (row 55), PROJECT-BRIEF.md (item 473)
Replaces CHANGES-phase-152.md.

Next: a REAL RUN of everything (phases 89 to 153), see the brief. Then old 56 (backups and run books).
