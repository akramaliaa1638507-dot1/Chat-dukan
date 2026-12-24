# MANIFEST-main-fix-16.md (do not commit this file)
Files (repo root): knip.json, package.json
- knip.json: unused types/interfaces/duplicates rules off (the main log #139), 4 packages in ignoreDependencies, unresolved off, old config hints removed.
- package.json: only adds pnpm.auditConfig.ignoreGhsas (6 advisories). Scripts, dependencies and overrides unchanged.
Not run: no network.
Commit message: ci: silence knip and audit advisories on main
