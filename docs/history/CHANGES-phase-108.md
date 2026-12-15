# Phase 108 (old name 37 part 2): the gateway webhook job and the merchant credentials loader; written, partly tested, NOT run with vitest

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Brief item 429. Old phase 37 is now three phases (107, 108, 109); later numbers moved forward by 1 again.

## 1. What I did NOT build, and why
The first real gateway adapter. You did not name a gateway. For Safepay (the usual first choice) I could not reach the official documents; the public SDKs I could read describe two different API generations. Writing the link creation from them would be guessing, so the adapter is phase 109.

## 2. What was built (works with any gateway, tested with a fake one)
- A gateway now also brings its webhook rules (signature, one secret per merchant) and a way to read the payment id from an event.
- The job: an accepted gateway event only points to a payment; the service asks the provider itself. A provider that cannot be asked, or a payment that changed meanwhile, is tried again later.
- The merchant's credentials: one encrypted secret per gateway account, read only by the server, only for a connected account. The webhook secret is among them.
- One shared empty list of gateways. Wiring in the API and the worker.

## 3. Tested
Plain harness (not vitest): 111 of 111 tests of the payments module, routes and API schemas passed, including a signed body passing the project's real signature check. Existing guard tests that read the server and worker files still pass.

## 4. NOT tested
vitest, supertest route tests, SQL files, the real typecheck, lint, knip.

## 5. Open (your decisions)
1. Name the gateway for phase 109 (Safepay, PayFast, XPay, or a wallet API), and give me its official integration documents or a sandbox account to read.
2. Gaps: an order cancel does not cancel its payment; nothing sends a customer's proof to the service.
3. The first real run is overdue: migrations 39 to 46, SQL tests, vitest, typecheck.

## 6. Next
Phase 109: the first real gateway adapter and the merchant's connection screen.
