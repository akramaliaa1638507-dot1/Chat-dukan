# 12. Store publishing: Play Store and App Store (phase 157, old name 58 part 1)

Written 2026-12-22 by Claude. Status: **a readiness check and a plan. The app has never been built for a store, no store account exists, and nothing here was run against Apple, Google or Expo.** The store rules below come from general knowledge, written without network access: they change, so verify each one in the store's current documents before you rely on it. Legal items are questions for a lawyer (see `docs/11-pakistan-launch-checklist.md`).

## 1. What the phone app is today
A merchant app (Expo SDK 54, React Native 0.81, Expo Router): sign in with email and password through Supabase Auth, two-step verification (TOTP), and the merchant's daily screens (conversations, orders, stock, assistant, approvals). The session is kept in the phone's secure store. English and Urdu with right-to-left layout.
Native modules in use (`mobile/package.json`): `expo-constants`, `expo-linking`, `expo-localization`, `expo-router`, `expo-secure-store`, `expo-status-bar`. **None of them asks the user for a permission.** There is no camera, photo picker, microphone, location, contacts or push notification module yet. `docs/runbooks` and the brief note that push (phase 23) needs a development build; it is not installed, so the first store version has NO push notifications.

## 2. The check: `node scripts/store/preflight.mjs`
Run it before every submission. Today it reports 4 blockers (S6, account deletion, was cleared in phase 164): the placeholder bundle id (S1, twice), no app icon (S2), no Android adaptive icon (S3). It also warns about the version (0.1.0) and the export-compliance statement. It is not run in CI on purpose (its blockers are true). `backend/src/store-preflight.guard.test.ts` tests the checks themselves on made-up folders.

## 3. Blockers and what each needs
| Id | Blocker | What to do |
| --- | --- | --- |
| S1 | `com.example.chatdukan` is a placeholder | The owner picks the final id, normally the reverse of a domain the company owns (for example `pk.chatdukan.app`). It can NEVER be changed after publishing. Set it in `mobile/app.json` (`ios.bundleIdentifier` and `android.package`). Needs the final company and domain (launch checklist C1, B4). |
| S2, S3 | No icon | A 1024 by 1024 PNG without transparency for iOS; an Android adaptive icon (foreground image on a background colour). Designer work. Put the files in `mobile/assets/` and set `expo.icon` and `expo.android.adaptiveIcon`. |
| S6 | **DONE in phase 164 (written, not run; the check now passes).** Old text: **No account deletion.** There is a way for a shop to delete a CUSTOMER's data (`POST /v1/shops/:shopId/privacy/delete-customer`) but no way for a signed-in person to delete their OWN account; the privacy map points to an "account flow" that does not exist yet. | As I understand the current rules, Apple (guideline 5.1.1(v)) and Google Play both require an account deletion path started from inside the app for any app that lets people create an account, and Google also asks for a web address for it. This is a BIG gate. It needs its own phase (backend, database, web and phone): what happens to a shop whose only owner deletes the account (transfer, or close the shop), what is erased now and what is kept for law (audit rows, orders), and a waiting period. Now designed in `docs/13-account-deletion.md` (phases 159 to 161); phase 159 (database) is written, 160 and 161 are not built. Until it exists the app cannot pass review. |

## 4. Accounts (owner, with the company details)
1. **Apple Developer Program** (paid every year). An organisation account normally needs a D-U-N-S number and a legal entity; a personal account is possible but shows a personal name as the seller.
2. **Google Play Console** (one-time fee). An organisation account needs company details and verification; some new personal accounts must test with a group of people for a period before they can publish: check the current rule.
3. **Expo account** for EAS builds (a free plan exists; build queues and limits differ by plan).
4. The seller name shown in both stores must match the legal business (launch checklist C1). Use a company email address, not a personal one, and two people who can sign in.
Cost and lead time of each were not checked here.

## 5. Build and release (EAS)
`mobile/eas.json` has profiles: `development`, `preview` (internal; an installable `apk` on Android) and `production`. Build numbers are kept by EAS (`appVersionSource: remote`, `autoIncrement: true` for production).
1. Public settings go in EAS environment variables, never in git: `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_WEB_URL` (the names the app reads). They are visible inside the app: never put a secret in an `EXPO_PUBLIC_` variable.
2. `npx expo-doctor` and `npx expo install --fix` first (the dependency versions were written from memory: `mobile/README.md`).
3. A `preview` build on a real phone, tested by a person in English and Urdu (launch checklist A9).
4. `eas build --platform all --profile production`, then `eas submit` for each store (store credentials stay on the owner's machine or in EAS, never in git).
5. Start with the testing tracks: TestFlight (Apple) and internal testing (Google). Then a staged rollout (Google) or a phased release (Apple).
6. **Rollback:** there is no over-the-air update module (`expo-updates` is not installed), so a bad version is fixed by a new build through review. Keep the backend compatible with the previous app version for at least two releases (add fields, do not rename or remove them).
7. Every release: version in `mobile/app.json`, a note of what changed, and the preflight.

## 6. Privacy answers (App Privacy labels and Google Data safety): a DRAFT from the code
To be checked by a person against the final build and the final privacy policy (launch checklist C5). From the code today:
- **Data the app collects or handles:** email address and sign-in identity (Supabase Auth); the merchant's shop details; customer names, phone numbers and conversation texts that the merchant sees (data of third parties, kept for the merchant); product, order and payment records. The session token in secure storage.
- **Tracking and ads:** none. No advertising SDK, no analytics SDK, no crash SDK in the phone app today (Sentry is planned, not installed): if one is added, this section and the labels change.
- **Permissions:** none requested. `PERMISSION_MODULES` in `scripts/store/preflight.mjs` lists the modules that would add one (camera, photo picker, notifications, microphone, location, contacts, media library): the preflight blocks until this section names a module that was added.
- **In transit:** all traffic is HTTPS to our API and to Supabase.
- **Shared with others:** the app itself sends data only to our API and to Supabase. Our backend sends messages through Meta and customer text to AI providers for replies: the privacy policy must say so, and the store forms ask about "sharing" and "processors": a lawyer decides how to answer.
- **Deletion:** see S6.
- **Children:** the app is for business owners and staff; not for children.
- **AI:** the app shows AI-written drafts and approval cards. Check each store's current rules for generative AI features (for example reporting of offensive AI output) before the first review.

## 7. Decisions for the owner
1. The final app name (30 characters at most) and bundle id (S1).
2. The export-compliance statement. The app uses standard HTTPS only; whether Apple's "exempt" answer applies is a legal statement. If the answer is yes, set `ios.infoPlist.ITSAppUsesNonExemptEncryption` to `false` in `mobile/app.json`.
3. Tablets: iPad support or phone only.
4. Launch countries and age rating (the questionnaires in both stores).
5. Whether the first release is Android first (cheaper, faster review) or both.
6. Who owns the store accounts and who can sign in when the owner cannot.

## 8. What the reviewer needs (review notes)
Two-step verification is mandatory in our app, so a reviewer cannot sign in without a code. Prepare a demo shop with fake data and a demo account with TOTP enrolled, and put the TOTP secret (or a way to generate codes) in the review notes. Rotate the demo account after each review. A reviewer must be able to reach the account deletion screen. Keep the demo shop free of real customer data.

## 9. Gates (all empty; the same list is part of the launch checklist)
- [ ] P1 Real bundle id and app name set; the preflight prints no blocker.
- [ ] P2 Icons and splash made and set.
- [ ] P3 Account deletion built, tested, and reachable from the app and from a web address.
- [ ] P4 A production build installed from a testing track on a real Android and a real iPhone, used for a week by the first merchants.
- [ ] P5 Privacy policy and terms published at final web addresses; the store privacy forms filled in from section 6 by a person.
- [ ] P6 Review notes and the demo account ready.
- [ ] P7 Store accounts opened with company details.

## 10. What comes next
Phase 158 (done, drafts): the store listing pack in `docs/store/` (texts in English and Urdu, the screenshot shot list, asset sizes, checks `scripts/store/check-listing.mjs`) and the release runbook `docs/runbooks/14-mobile-release.md`. Phase 159 (proposed): account deletion. Nothing in this document was run.
