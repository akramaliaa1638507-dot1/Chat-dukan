# Phase 107 (old name 37 part 1): the payment gateway framework and the proof picture retention; written, partly tested, NOT run with vitest

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Brief item 428. Old phase 37 is now two phases: this one and 108.

## 1. Your question: how long must the proof picture be kept?
Pakistan: 6 years after the end of the tax year (Income Tax Ordinance 174(3), Sales Tax Act 24), longer while a case is pending. That is about 7 years at most, so our 7 years is right. I decided: the picture that proves a CONFIRMED payment is kept 7 years; other pictures follow the normal 90 days; a customer erasure does not remove it. Not legal advice; a local legal check is still open.

## 2. What was built
- Gateway framework (no real provider): the port, a registry, a service that asks for a checkout link and applies a gateway event after asking the provider itself.
- A webhook is only a pointer. We compare amount, currency, reference and id with OUR payment before anything is confirmed.
- Money that arrives on an already failed or cancelled payment is logged for the merchant and changes nothing.
- A sixth route: `POST /v1/shops/:shopId/payments/:paymentId/link`.
- Wired with an empty registry: asking for a link answers 409 until phase 108.
- The retention fix in `chat-retention.ts` and `media-handler.ts`.

## 3. Tested
Plain harness (not vitest): 18 gateway tests, 7 gateway guard tests, 3 retention guard tests, the earlier payment tests, the six route handlers against an express stand-in, the existing privacy tests, and a strict typecheck of the module. All passed.

## 4. NOT tested
vitest, supertest route tests, SQL files, the real typecheck, lint, knip, the retention SQL on a database.

## 5. Open (your decisions)
1. Which gateway first for phase 108 (Safepay, PayFast, XPay, or a wallet API)?
2. Should the proof picture stay after a customer's erasure request? (I said yes.)
3. Gaps: an order cancel does not cancel its payment; nothing sends a customer's proof to the service.
4. The first real run is overdue: migrations 39 to 46, SQL tests, vitest, typecheck.

## 6. Next
Phase 108: the first real gateway, the merchant's connection and the webhook job.
