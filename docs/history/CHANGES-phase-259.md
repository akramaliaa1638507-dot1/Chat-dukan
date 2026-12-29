# Phase 259: WhatsApp and web chat switches now work

Old 54 (feature flags) was already built in phases 146 to 149. One gap was found: the two channel flags could be switched off on `/admin/flags`, but nothing checked them.

## Built
- Migration 105 `private.shop_country(shop)` so country flags can be read.
- Web chat off: no new visitor session and no new message; old messages can still be read.
- WhatsApp off: connecting is refused; a queued reply is marked not sent (`channel_off`), not sent later.
- Changes reach other processes within 30 seconds. Texts in English and Urdu. SQL test and unit test.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The channel gate test run with a small stand-in for vitest: 1 of 1 passed. The web chat, send and route changes have no new test.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 105, SQL tests, build, CI. The switches were not tried on a running system.

## Open problems
1. Incoming WhatsApp messages are still received and stored while off, and the AI may still run for them (its reply is not sent).
2. Telegram, Meta chat, SMS, email, Shopify, WooCommerce and Google Sheets have no flag yet.
3. The web chat widget shows its general error while off.
