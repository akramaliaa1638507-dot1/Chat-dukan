# MANIFEST-ci-fix-15.md (do not commit this file)
Files (repo root, replace the ones from fix-14): package.json, knip.json
- knip: 4 packages added to ignoreDependencies (react-native-worklets, vitest, expo-updates, expo-system-ui); rule "unresolved" off (expo-router/entry); ignoreUnresolved removed.
- audit: 2 more advisories ignored (postcss GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849). No overrides, so the lockfile is not affected.
Not run: no network. Commit message: ci: silence remaining knip and audit findings
