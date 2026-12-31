# CashFlow API (phase 282). Written, not run.

Base: `https://<backend address>/v1/public/cashflow`. Header: `Authorization: Bearer cfk_...` (made on the CashFlow page; shown once).
Amounts are whole minor units with an ISO currency; times are ISO 8601 UTC. About 120 requests a minute per network.

| Call | Key | What it does |
|---|---|---|
| `GET /balances` | read | balance per currency and account kind |
| `GET /transactions?before=<posted_at>` | read | newest 100 journals; the next page starts AT the last `posted_at`, so drop ids already seen |
| `POST /expenses` + `Idempotency-Key` | write | `{"category":"rent","amount_minor":5000,"account_id":"<optional>"}`; a retry returns the same id |

Not built yet: outgoing webhooks, invoices and payments over the API. Keep a key on a server, never in a browser or app.
