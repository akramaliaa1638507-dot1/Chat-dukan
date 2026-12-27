# Phase 198: WooCommerce web screen

## Built
- Web screen `/dashboard/woocommerce` (connect, connected, problem and reconnect, disconnect, last 20 orders), menu entry (web only), English and Urdu.
- `GET /v1/shops/:shopId/woocommerce/orders`; `last_error` and `last_sync_at` in the connection state; isolation registry row.
- Fix: a successful product read erased the `webhooks_failed` warning. A successful webhook registration now clears it.
- Shared schema test for the new shapes, nav test updated.

## Tested
- Parse (syntax) check of the changed files with `tsc --noResolve`. Nothing else.

## NOT tested
- Typecheck, vitest, lint, build, the screen in a browser, a real WooCommerce store. CI for 183 to 198, migrations 72 to 77.

## Open
- Phone screen: phase 199.
- A store in error cannot be reconnected under a different address without disconnecting first.
- Without `PUBLIC_API_URL` no webhooks are created and no warning is shown.
- The webhook fix has no test of its own (no database test harness was run).
