# WooCommerce (old phase 42)

Facts checked 2026-12-26: REST v3 with a consumer key and secret over HTTPS; a store can send them to us through
`/wc-auth/v1/authorize` (callback must be HTTPS); webhooks are signed `X-WC-Webhook-Signature` (base64 HMAC-SHA256 of the body).

| Phase | What | State |
|---|---|---|
| 193 | Rules: store address, signature, product mapping | written, not run |
| 194 | Connect a store (migration 76, API, private-network protection) | written, not run |
| 195 | Product and stock read: after connecting, then every hour (migration 77) | written, not run |
| 196 | Webhooks: changes arrive at once, deleted products | written, not run |
| 197 | Orders: create and cancel in the store | written, not run |
| 198 | Web screen, order list, sync state (mockup first) | written, not run |
| 199 | Phone screen | written, not run |

Phase 194: the merchant creates REST keys in WooCommerce (Read/Write) and types them with the store address; nothing unsigned
is received. `/wc-auth` is not used. The keys are tried (read only), the currency must match, then they are stored encrypted.
One live commerce store per shop. Open: write permission is only proven by the first order (196); screen came in 198.

Phase 195: 5 products a page, variations read per product, only stock the store counts is written. Not seen yet: a deleted
product (196), stock counted on a variable parent. `_fields` and paging are not tried against a real store.

## Phase 196

Connect queues the creation of four product webhooks at `<api>/webhooks/woocommerce` (needs PUBLIC_API_URL), one secret per
store. The unsigned `webhook_id=<n>` ping is answered 200 and ignored. The store is recognised by `X-WC-Webhook-Source`: if it
differs from the typed address (for example www), events are refused and only the hourly read applies. Disconnect does not
delete the webhooks in the store (WooCommerce disables them after failures).

## Phase 197 (no migration)

An accepted order is created once as `on-hold` (unpaid), without customer data; a cancel sets it to `cancelled`. It reuses the
table `shopify_order_exports` (the column `shopify_order_id` holds the WooCommerce id). MUST be tested on a real store: stock
goes down on create and comes back on cancel; a store with taxes on may add tax and change the total.

## Phase 198 (no migration)

Web `/dashboard/woocommerce`: connect, connected, problem. `GET .../woocommerce/orders` (last 20, no customer data); the
state has `last_error` and `last_sync_at`. `webhooks_failed` is now cleared only by a successful webhook registration or a
new connect or disconnect, not by a product read.
