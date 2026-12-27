# Phase 203: Google Sheets phone screen

## Built
- `mobile/src/components/google-sheets-panel.tsx`, menu entry now web and mobile, two new texts (en, ur).
- Web callback takes the shop from `state` (needed when the connection starts on the phone).

## Tested
- Parse (syntax) check of the changed files. The `state` decoding with a sample value.

## NOT tested
- Typecheck, vitest, lint, mobile bundle, a phone, any call to Google. CI for 183 to 203, migrations 72 to 78.

## Open
- Connect on the phone needs a sign-in in the browser.
