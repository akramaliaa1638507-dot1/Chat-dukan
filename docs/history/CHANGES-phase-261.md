# Phase 261: switches for Shopify, WooCommerce and Google Sheets, and a fix of phase 259

## Fixed
- Phase 259 attached the WhatsApp switch to the WooCommerce import job, not to WhatsApp sending. So WhatsApp "off" did not stop queued replies (only connecting). Claude's mistake. Fixed, and the wiring test now checks each handler by name.

## Built
- Flags `channel.shopify.enabled`, `channel.woocommerce.enabled`, `channel.google_sheets.enabled`.
- Off: connecting is refused; import, product, webhook set-up, order export and sheet jobs are skipped (finished, not failed). No migration.
- Order cancellations are still sent to the store (on purpose: they close what we already created).

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The gate and wiring tests run with a small stand-in for vitest: 5 of 5 passed. Text checks of other tests that read worker.ts were compared (none broke; pattern checks not compared).

## NOT tested
- Typecheck, lint, vitest, build, CI. Nothing tried on a running system.

## Open problems
1. An order accepted while a store is switched off is never sent to it later.
2. Incoming store webhooks and messages are still received and applied or stored.
3. SMS and email have no switch.
