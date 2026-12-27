# Phase 199: WooCommerce phone screen

## Built
- Phone screen (connect, connected, problem and reconnect, disconnect, last 20 orders) and its place in the phone menu.
- Nav test updated.

## Tested
- Parse (syntax) check of the changed files with `tsc --noResolve`. Nothing else.

## NOT tested
- Typecheck, vitest, lint, build, a device or emulator, a real WooCommerce store. CI for 183 to 199, migrations 72 to 77.

## Open
- Same as phase 198: a store in error cannot be reconnected under a new address without disconnecting; no webhooks and no warning without `PUBLIC_API_URL`.
