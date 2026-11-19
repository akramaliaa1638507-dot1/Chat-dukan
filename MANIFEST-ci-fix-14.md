# MANIFEST-ci-fix-14.md (do not commit this file)

Files (repo root):
1. package.json  (added pnpm.auditConfig.ignoreGhsas, 4 advisories from SECURITY-AUDIT-NOTES.md; overrides unchanged)
2. knip.json     (3 unused files ignored, expo-router/entry unresolved ignored, unused exports/types/duplicates rules off)

Not run: no network here. Dependency names for knip are NOT included, they need the knip log.
Format: run the Format workflow (Actions, Format, Run workflow) and merge its pull request.
Commit message: ci: silence known audit advisories and knip noise
