# 14. Mobile release and bad release

Status: written from `mobile/eas.json`, `docs/12-store-publishing.md` and general knowledge of the two stores' release tools, not tried. No build was ever made for a store. Not tried.

## Signs
A new app version crashes at start, cannot sign in, shows wrong data, breaks Urdu layout, or a store reviewer rejects it. Or you are preparing a normal release.

## First 5 minutes (bad release)
1. S1 if sign-in or money screens fail for everyone; S2 otherwise.
2. **Stop the spread:** in Google Play halt the staged rollout; in App Store Connect pause the phased release or remove the version from sale (the exact buttons were not checked here). Do this before you diagnose.
3. Check the backend first: a backend change that broke the old app looks like an app bug. Compare with the last backend deploy time.

## Diagnose
1. Which version and platform (the store's crash reports; the app has no crash tool of its own yet: Sentry is planned, not installed).
2. Does the same version work against staging? Does the previous version still work against production? If the previous app works, the new build or its settings are at fault; if not, the backend is.
3. A wrong public setting in the build: `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_WEB_URL` (a build points at staging, or a key from the wrong project).

## Fix
There is no over-the-air update (`expo-updates` is not installed) and no minimum-version check in the API, so a bad version cannot be switched off from the server. Options, in order: (1) make the backend compatible with the bad version if the fault is there; (2) build the fix, test it from a testing track on a real phone, submit it and ask each store for an expedited review (the request process was not checked here); (3) re-release the last good build as a new version number (a store never accepts an older number).
Normal release: version in `mobile/app.json`, `node scripts/store/preflight.mjs` and `node scripts/store/check-listing.mjs --final`, `eas build --profile production`, a testing track first, then a staged rollout, watch the first day.

## Verify
A fresh install and an update from the previous version both sign in (with two-step verification), show the inbox, and open in Urdu. The store's crash rate falls.

## After
Write what slipped through the testing track and add it to the release checklist. Keep the backend compatible with the previous two app versions.

## Gaps
No minimum-version or force-update mechanism; no crash reporting in the app; no over-the-air updates; the store buttons and review-expedite steps were not checked; no build has ever been made.
