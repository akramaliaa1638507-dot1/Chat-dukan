# Store listing pack (phase 158)

Draft material for the App Store and Google Play listings. **Written by Claude from what the app does today; nothing was submitted, no store account exists, and the store rules and sizes below come from general knowledge without network: verify them in App Store Connect and Play Console before you rely on them.** The checks are `node scripts/store/check-listing.mjs` (draft mode: TODO and missing assets are warnings) and `node scripts/store/check-listing.mjs --final` (before a submission: they are blockers).

## What is here
- `listing.json`: names, subtitle, short and full descriptions, keywords, what's new, in English (`en-US`) and Urdu (`ur`), plus the web addresses and review notes the stores ask for (all `TODO` until real), and the intended age-rating and AI answers. The checker keeps every text inside the limits (the app name 30; Apple subtitle 30, promotional text 170, keywords 100, description 4000; Play short description 80, full description 4000).
- This file: the rules for the copy, the screenshot shot list, the asset sizes.
- `assets/` (not made yet): put the PNG files there (section 3).

## 1. Rules for the copy (true, and not borrowed)
1. Every claim must be true of the build that ships. Re-read the texts against the app before each submission. Today the copy says: one inbox for customer chats, orders and stock and deliveries, payment proof checks and refund requests with the owner's approval, an AI helper that drafts replies and suggests actions (price changes and refunds need the owner's approval), English and Urdu with right-to-left, two-step verification. It does NOT promise: push notifications (none in the first version), Shopify or other channels (after launch), auto-pilot AI, or guaranteed sales.
2. Never say or imply WhatsApp or Meta made or endorse the product. The texts carry a sentence that says so; the checker blocks a listing without it. Check Meta's brand rules for how the name "WhatsApp" may be written in a listing.
3. Do not name competitors, do not use "best" or "#1", do not quote reviews, do not show prices (the stores have rules on each).
4. The Urdu copy was written by Claude and MUST be read and corrected by a native reader. Roman Urdu is not used in the listing.
5. The description says an account and a shop made on the website are needed: both stores' reviewers dislike an app that opens to a dead end. The first screens must match that sentence.

## 2. Screenshot shot list (8 per language; show demo data only, never real customers)
1. Inbox with a few demo conversations.
2. One conversation with an AI draft reply waiting for the owner.
3. An approval card (price change) with Approve and Reject.
4. An order with its payment proof and delivery status.
5. Stock overview with a low-stock item.
6. The AI assistant answering a sales question.
7. The same inbox screen in Urdu, right to left (the Urdu set uses Urdu screens throughout).
8. Settings: two-step verification and language.
Same size for every screenshot of one set. Add short captions only if the text is also in the screenshot's language. Blur or invent any phone number and name.

## 3. Assets (to make with a designer; sizes from general knowledge)
| File in `assets/` | Size | Notes |
| --- | --- | --- |
| `icon-1024.png` | 1024 by 1024 | App Store icon. No transparency (the checker reads the PNG header and blocks an alpha channel). Also the source for the app icon (`expo.icon`). |
| `play-icon-512.png` | 512 by 512 | Play Store icon. |
| `feature-graphic-1024x500.png` | 1024 by 500 | Play Store feature graphic. |
| `screenshots/en-US/01.png` to `08.png`, `screenshots/ur/01.png` to `08.png` | one size per set, 2 to 8 files | The pixel sizes the stores accept change with each phone generation: take the current size from App Store Connect (6.9-inch iPhone) and Play Console (phone). |
The Android adaptive icon (`mobile/assets/`) is separate and is checked by `scripts/store/preflight.mjs` (S3).

## 4. Before a submission
1. `node scripts/store/preflight.mjs` has no blocker (app config, ids, account deletion).
2. `node scripts/store/check-listing.mjs --final` has no blocker.
3. A person read the English and the Urdu texts against the real build.
4. The web addresses in `listing.json` open: privacy policy, support, marketing, account deletion (the last one is required by Google Play for apps with accounts, as I understand the rule).
5. Release steps: `docs/12-store-publishing.md` section 5 and the runbook `docs/runbooks/14-mobile-release.md`.
