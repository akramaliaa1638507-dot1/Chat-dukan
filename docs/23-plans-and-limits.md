# Plans and limits (old 47)

Phases (estimate): 226 rules (written), 227 database (written; migration 85), 228 counting (written; SMS only, migration 86), 229 the other meters, 230 API and admin, 231 web, 232 phone.

- A limit is per period. null = no limit; a meter not named = not included. A shop's exception wins.
- Plan in force: trialing, active; past_due and grace only until grace_until.
- No pay-later: over the limit is refused.
- Plan names and prices are the owner's choice and are data, not code.

Owner chose "a" (free days, then stop). 14 days and the trial numbers are Claude's proposal (migration 86). Enforced only with BILLING_ENFORCED=true.

## Phase 229: what each meter counts

| Meter | Counted when | Over the limit |
|---|---|---|
| ai_message | one customer message the model would answer | fixed text, conversation goes to a person |
| voice_minute | stored in SECONDS (estimate from file size, can be above the real length); limit is in minutes | treated as unreadable note, goes to a person |
| image_analysis | one picture sent to the model | goes to a person; a payment screenshot is not linked to its payment |
| template_message | one WhatsApp template sent by a member | 402 plan_limit_reached, nothing stored |
| assistant_run | one question to the assistant | 402 plan_limit_reached, nothing stored |
| sms | parts of an order SMS (228) | not sent |

Screens (231, 232) must show voice usage divided by 60.
Not counted: logistics advice runs, execution of approved proposals, platform jobs.
BEFORE turning this on: a shop older than the trial and without a subscription is refused at once.

## Phase 230: API and admin

- Shop: `GET /v1/shops/:shopId/billing` (billing.read). Read only. Voice is shown in minutes.
- Admin: `/v1/admin/billing`: `GET plans`, `POST plans`, `GET shops?q=`, `POST subscription`, `POST override`. Migration 87.
- Read: support, finance, super_admin. Change: finance, super_admin (proposal). Every change needs a reason and is logged.
- NOT done: the end of a paid period is not enforced and the period does not move forward by itself. An `active` subscription stays in force, with the same counters, until someone changes it.
- The change log has no read route yet.

## Phase 233: any payment provider (migration 88)

Owner, 2026-12-28: Lemon Squeezy ends on 31 March 2027, so build for Paddle, but changing the provider must not mean changing the whole code.

- One interface: `modules/billing/provider.ts`. A new provider = one new file plus its rows in `billing_plan_prices`.
- One database function `private.apply_billing_event` changes subscriptions for every provider (once per event, old events ignored).
- A paid period now ends on its own, with 3 days extra for a late renewal message (Claude's assumption). A renewal starts new counters.
- Plan: 233 core (done, NOT wired), 234 Paddle adapter and webhook route, 235 checkout and price mapping API, 236 web buttons, 237 phone.
- Manual payment (bank transfer, EasyPaisa) already works through the admin API of phase 230, with no provider.
- RISK: Paddle's acceptable use policy bans mass marketing products, including SMS and message app marketing (seen in search, 2026-12-28). ChatDukan must be described as order and customer support software, and Paddle may still refuse it. Ask Paddle before the adapter is relied on.
- A closed shop does not cancel its provider subscription yet.

## Phase 234: Paddle adapter

- Address to enter in Paddle (Developer tools, Notifications): `<API address>/webhooks/billing/paddle`, events `subscription.*`. Secret in `WEBHOOK_SECRET_PADDLE`.
- The checkout (235) must send `custom_data.shop_id`.
- A late payment keeps the plan 7 days from the start of the unpaid period (assumption).
- Migration 89 lets the API run the apply function.
- NOT tried with a Paddle sandbox account.

## Phase 235: payment link and prices (migration 90)

- Admin: `GET` and `POST /v1/admin/billing/prices` connects a Paddle price id (`pri_...`) to a plan. One price per plan.
- Shop: `GET offers` (billing.read), `POST checkout` and `POST manage` (billing.manage, only the owner).
- A shop with a running online subscription cannot open a second checkout.
- Env: `PADDLE_API_KEY`, `PADDLE_ENVIRONMENT` (sandbox unless `live`).
- Paddle needs a default payment link page that loads Paddle.js: build in 236.

## Phase 236: web buy buttons and /pay

- Owner sees buy buttons or "manage subscription" on `/dashboard/billing`.
- `/pay` loads Paddle.js. In Paddle set Checkout settings, default payment link = `<web address>/pay`. Web env: `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`.
- Paddle.js is loaded from cdn.paddle.com on `/pay` only (Paddle does not allow a copy). If a Content-Security-Policy is added later, allow Paddle there.

## Phase 237: no buying inside the phone app

The phone app only shows the plan and use (phase 232). No buy button, price, payment link or "buy on our website" text, because Apple and Google restrict this and the rules differ by country (searched 2026-12-28). Check the current store rules before the app is submitted. The owner buys on the web.

## Phase 238: paying by hand (migration 91)

- Owner: `GET` and `POST /v1/shops/:shopId/billing/manual` (billing.manage). Staff: `GET` and `POST /v1/admin/billing/claims`.
- Staff must see the money in the real account before approving. A transaction id proves nothing by itself.
- Approval gives 30 days (assumption). Early payment for the same plan adds to the old end; counters restart at approval.
- Env `BILLING_MANUAL_INSTRUCTIONS`. Plans have no price in the database: write prices in that text.
- Next: 239 web screen for the owner, 240 admin screen. A Pakistani gateway adapter waits until one is chosen and its docs are read.

## Phase 239: owner screen for paying by hand

`/dashboard/billing` shows the payment instructions, a form (plan, method, transaction id, amount) and the last claims, to billing.manage only.

## Phase 240: staff screen

`/admin/claims`: list, note, approve or reject. Approving needs the box "I saw this money". No menu link, like the other admin screens: open the address.

## Phase 241: prepaid top-up, the base (migration 92)

- When the plan's monthly limit is finished, the extra part is taken from `usage_topups`. No balance: refused as before.
- The balance works only while the plan is in force. It does not expire (assumption).
- Staff add units: `POST /v1/admin/billing/topups` (finance, super_admin), logged.
- Next: 242 top-up packs and buying them with a manual payment; 243 web and phone screens showing the balance.

## Phase 242: top-up packs (migration 93)

- Staff: `GET` and `POST /v1/admin/billing/packs` (code, meter, units, price in PKR, active).
- Owner: `GET /billing/manual` also lists the packs; `POST` takes `pack_code` instead of `plan_code`, amount = price.
- Approval adds the units and leaves the subscription alone. Still one open claim per shop.
- Screens: 243.

## Phase 243: screens for packs and balance

- Owner: the payment form offers plans and packs; a pack's amount is filled in. The usage list shows the extra balance (web and phone).
- Staff: `/admin/packs`.

## Phase 244: staff screen for shops

`/admin/shops`: search shops; give a plan for N days, set or remove a special limit, add or take back units. A reason is needed. Old 51 split: 244 shops, 245 plans and prices, 246 usage per shop.

## Phase 245: staff screen for plans and prices

`/admin/plans`: add or change a plan (limit per item: a number, "no limit", or empty = not included) and connect a provider price ID. A reason is needed.

## Phase 247: staff AI controls (migration 95)
- `/admin/ai`: stop or start AI for all shops, our company AI, or all AI. One shop: by shop ID here, or on `/admin/shops`.
- A staff hold on a shop blocks every AI agent of that shop and the owner cannot lift it (table `ai_staff_holds`).
- Staff can set a shop's AI budgets. From phase 248 (migration 96) that value is a ceiling for the owner.
- Read: support, finance, engineer, super_admin. Stop or start: engineer, super_admin. Budget: finance, super_admin (Claude's proposal).
- Web only (agreed admin panel exception). The budget of the company AI (platform scope) is not on this screen.

## Phase 246: staff see a shop's use (migration 94)

`GET /v1/admin/billing/usage?shop_id=` and the shop's box on `/admin/shops`. `supabase/tests/billing_flow.sql` runs the billing functions with a real shop.

## Phase 248: staff ceiling and staff stop notice (migration 96)

- The owner may lower a staff budget, not raise it. Staff (finance, super_admin) can remove the ceiling.
- The shop's AI limits screen (web and phone) says when our team stopped its AI. The staff reason is not shown.

## Phase 249: company AI budget (migration 97)

On `/admin/ai`: day and month budget of the company AI in USD, with what was spent. Change: finance, super_admin. No budget means calls are refused.
