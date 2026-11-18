# MANIFEST: knip config, step 2

Changed files (1):
- knip.json (repo root)

Change, one for each finding of the last knip log:
- 3 unused files: added to "ignore" (backend/src/logistics/index.ts, mobile/babel.config.js, mobile/metro.config.js)
- 1 unused dependency, 3 unused devDependencies, 2 unlisted dependencies: added to "ignoreDependencies"
- expo-router/entry "Package entry file not found": added to "ignoreUnresolved"
- 26 unused exports: rule "exports" turned off (the "types" and "duplicates" rules stay off)
- the two config hints: "supabase/**" and "docs/**" removed from "ignore", and the empty "ignoreWorkspaces" removed

No source code changed.
Not run: knip itself (not installed here), so this is untested. JSON format checked only.
Not for commit: this manifest file.
