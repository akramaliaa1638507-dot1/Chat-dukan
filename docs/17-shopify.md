# Shopify (old phase 41)

Source of truth: brief 3.5 and docs/02 section 12. A connected Shopify store owns catalog and stock.

| Phase | What | Status |
|---|---|---|
| 183 | Pure rules: shop domain, signature, owner of the catalog, stale copies, product mapping | written |
| 184 | Migration 71: `external_refs`, one store per shop, privacy entry | written, not run |
| 185 | Connect a store and receive webhooks | written, not run |
| 186 | Sync worker: part 1 first import and product updates (written, not run); part 2 stock, reconciliation, shop/redact | written, not run |
| 187 | Web screen (mockup approved 2026-12-26) | written, not run |
| 188 | Phone: connection status | written, not run |
| 189 | Orders into Shopify: table (migration 74) and what is sent | written, not run, not wired |
| 190 | Orders into Shopify: sending job, stock hold to sale, `write_orders` scope | written, not run |
| 191 | Orders into Shopify: cancel and restock | written, not run |
| 192 | Web and phone: state of orders in Shopify (a list on the Shopify page; no order page exists yet) | written, not run |

Orders written back to Shopify (docs/02 section 12 item 2): phase 189 (decided 2026-12-26).

## Facts checked on 2026-12-26 (check again in phase 185)

- New custom apps need expiring offline access tokens since 2026-12-01: store a refresh token and renew.
  https://shopify.dev/changelog/posts/expiring-offline-access-tokens-required-for-new-custom-apps-as-of-december-1-2026
- Public apps: the same, with a deadline of 2027-01-01 for existing ones. A new app must do it from the start.
- Webhooks: HMAC-SHA256, base64, over the raw body, with the app's client secret. Order of delivery is not guaranteed.
  https://shopify.dev/docs/apps/build/webhooks/delivery-structure
- Shopify has new rules on protected customer data for custom apps. Read them before any order or customer sync.

## Phase 185

Decision (owner left it to Claude, 2026-12-26): ONE PUBLIC APP. A custom app serves one store only.

Flow: Shopify opens `<web>/shopify?<signed query>`; the signed-in merchant picks a shop; `POST .../shopify/start` returns the Shopify
permission address; Shopify returns to `<web>/shopify/callback?<signed query>`; `POST .../shopify/complete` connects. Both web pages
are phase 187. Webhooks arrive at `<api>/webhooks/shopify`.

App settings (Dev Dashboard or shopify.app.toml): App URL `<web>/shopify`; redirect URL `<web>/shopify/callback`; scopes
`read_products,read_inventory,write_orders`; webhooks `app/uninstalled`, `products/create`, `products/update`, `products/delete`;
compliance topics `customers/data_request`, `customers/redact`, `shop/redact`, all to `<api>/webhooks/shopify`.
Server: SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET.

Open:
1. BEFORE APP REVIEW: the App Store requires Shopify billing for app charges (requirement 1.2) unless Shopify grants an exception.
   This conflicts with Lemon Squeezy. Owner to decide or ask Shopify.
2. Phase 186: renew the access token (1 hour; refresh token 90 days); delete `external_refs` on `shop/redact` (needs a grant or function).
3. A `shop/redact` for an already disconnected store is stored unresolved and no handler runs. Phase 186 must cover it.
4. Disconnecting in ChatDukan revokes our token; it does not remove the app from the Shopify store.

## Phase 186 part 1 (migration 72)

Connect queues `shopify.import` (8 products a page, by id). Product webhooks apply after the currency check. A store in another
currency imports nothing (`currency_mismatch`). A product with more than 100 variants is skipped. A repeated SKU is dropped.

## Phase 186 part 2 (migration 73)

Add the webhook topic `inventory_levels/update`. Stock changes in a 15 minute window become one store read. Stock is the store's
total sellable quantity, never below what ChatDukan orders hold; untracked variants are not touched. 03:50 UTC: every connected
store is read again, and links of connections ended over 20 days ago are removed (this covers `shop/redact`).

Open: (1) ChatDukan orders do NOT reduce stock in Shopify (no order sync, read scopes only), so a later read can bring sold stock
back: decide before real selling. (2) A missed delete webhook is not repaired by the nightly read. (3) Local edits of a Shopify
product are not blocked. (4) Hand-made products can appear twice after import, also after a reconnect later than 20 days.
(5) Query fields, cost and API version 2026-10 are not tried against a real store.

## Phase 189

No customer data is sent (items, amounts, delivery fee, our order number, a tag). An order with a discount, tax or an item that
is not from the store is refused. For phase 190: `orderCreate` needs `write_orders` (the merchant connects again) and has no
idempotency key, so a lost answer must be looked up by tag (may need `read_orders`); after Shopify created the order, the
ChatDukan hold must be turned into a sale, or the stock is counted twice; a cancel must restock in Shopify; development and
trial stores allow five new orders a minute. Protected customer data approval: check before going live.

## Phase 190

`order.accepted` creates the order once (`sending` is saved before the call). A lost answer is looked up by tag, never resent;
not found: `unknown`. After `created`, the hold is committed as a sale. Scopes now include `write_orders`: a store connected
earlier gets `reconnect_needed`. Open: a cancelled order is not cancelled in Shopify (191); `unknown` and `failed` are not shown
yet (192); the tag search, the mutation and the protected customer data rule are not tried against a real store.

## Phase 191 (migration 75)

`order.cancelled` cancels the Shopify order with restock, no email, no refund call (the order is unpaid there). MUST be tested:
whether an unpaid order is restocked by `orderCancel`. The cancel runs in the background in Shopify; a later failure there is not
seen. Problems stay as `cancel_failed` or `cancel_unconfirmed` (shown in phase 192).
