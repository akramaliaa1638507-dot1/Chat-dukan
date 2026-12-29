# Phase 260: switches for Telegram, Messenger and Instagram

## Built
- Flags `channel.telegram.enabled`, `channel.messenger.enabled`, `channel.instagram.enabled` (global, country, shop). They show on `/admin/flags`.
- Off: connecting is refused; a queued reply is marked not sent (`channel_off`). Disconnecting and old history stay. No migration.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The checks of the new wiring test were run by hand and matched; the test itself was not run in vitest. No test of the off behaviour.

## NOT tested
- Typecheck, lint, vitest, build, CI. The switches were not tried on a running system.

## Open problems
1. Incoming messages are still stored while off, and the AI may still run for them.
2. Shopify, WooCommerce and Google Sheets have no switch yet (261). SMS and email have none.
