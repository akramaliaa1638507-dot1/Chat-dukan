# 11. Pakistan launch checklist (phase 156, old name 57)

Written 2026-12-22 by Claude. **Nothing on this list is done or verified. Every box is empty.** It is a list of what must be true before the first real merchant, built from the code, the brief and the docs. Legal, tax and account items are written as QUESTIONS for a lawyer, an accountant and the provider: Claude does not give legal or tax advice and did not look up current rules.
"Gate" means: do not launch until it is done. "Soft" means: can follow in the first weeks if the owner accepts the risk in writing.

How to use: work top to bottom. Put a date and a name next to each box when it is done. When a gate fails, stop and fix it; do not move the date.

## A. The real run (gates) — nothing below counts until this passes
- [ ] A1 (gate) `CI` is green end to end: install, lint, typecheck, tests, build, every migration applied to a local Supabase, every SQL suite in `supabase/tests` (docs/06 section A, docs/07). Phases 89 to 156 have never run.
- [ ] A2 (gate) The first real error logs were fixed, one file at a time. The brief lists the known risks (docs/06 section B).
- [ ] A3 (gate) `pnpm security:scan` has no finding on the final code (`scripts/security-scan.mjs`).
- [ ] A4 (gate) A staging copy exists that matches production settings, with a test shop with a connected WhatsApp number.
- [ ] A5 (gate) All six load scenarios of `loadtests/README.md` ran on staging and met their targets; the numbers are written in the brief.
- [ ] A6 (gate) The cases of `docs/09-agent-red-team-checklist.md` were run by hand; every failure has a fix and a test.
- [ ] A7 (gate) One restore drill passed (`docs/10-backup-and-restore.md`), the real RTO and RPO are in `docs/runbooks/drill-log.md`, and they are acceptable to the owner.
- [ ] A8 (gate) The owner read `docs/runbooks/README.md` and `docs/runbooks/incident-response.md`; one runbook was tried on staging (suggest: dead letter replay, then the AI emergency switch).
- [ ] A9 (gate) Every screen was opened on a real phone and in a browser, in English and in Urdu (right to left), by a person (docs/06 section C). Urdu text was read by a native reader (docs/06 section B item 7).
- [ ] A10 (soft) An independent review of the row level security and a penetration test of the API, webhook, admin and public pages (docs/08 section 8). Recommended before many merchants; the owner decides in writing.
- [ ] A11 (gate) A dependency audit with network, and a secret scan of the whole git history (docs/08 section 6).

## B. Production settings (gates)
Production refuses to start without some of these (`backend/src/config.ts`); check all of them on the API, the worker and the web app:
- [ ] B1 `DATABASE_URL` (API) and `WORKER_DATABASE_URL` (worker, direct connection, role `app_worker`), `SUPABASE_URL`, and the Supabase keys the web app needs.
- [ ] B2 `SECRETS_KEYS` and `SECRETS_ACTIVE_KEY` set together, and the keys stored in a vault with two holders (docs/10 section 3).
- [ ] B3 `WEBHOOK_SECRET_WHATSAPP` (the Meta app secret, at least 16 characters) and `WHATSAPP_VERIFY_TOKEN` (at least 16 characters).
- [ ] B4 `WEB_ORIGIN` is the real web address (one address; CORS allows only it) and `TRUST_PROXY_HOPS` equals the real number of proxies in front of the API.
- [ ] B5 `RATE_LIMIT_ENABLED` is true (production refuses false) and `AI_PROVIDER_BASE_URL_OVERRIDE` is NOT set (production refuses it).
- [ ] B6 AI provider keys set for the providers we use; `AI_DISABLED_SCOPES` empty; a hard monthly spending limit set at each AI provider's account.
- [ ] B7 `ENABLED_COUNTRIES` or the flag `country.enabled` (`/admin/flags`) turns on Pakistan only. Today the pack's own defaults are COD on by default and an automatic order limit of PKR 5,000 that is an ASSUMPTION in `shared/src/registry/packs/pk.ts`: the owner must confirm or change it.
- [ ] B8 `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID` and `META_GRAPH_VERSION` match the live Meta app (section D).
- [ ] B9 The first platform admin exists with a second factor, and a second person has an admin account too (`private.admin_users`).
- [ ] B10 The kill switches were tried on staging: `AI_DISABLED_SCOPES=all`, the flags `ai.*.enabled`, a shop kill switch, the country flag.
- [ ] B11 Monitoring: errors and logs reach a person (the alert wiring of docs/03 section 9 is design only, so this needs building or buying: error tracker, uptime check, queue age and dead letter alerts, backup-missing alert). **Gate: at least uptime, error and dead-letter alerts.**
- [ ] B12 The daily backup runs from another machine, is encrypted, and is kept away from the production account (docs/10 section 4). The storage files (`customer-media`) have a plan (open in docs/10).

## C. Company, legal, tax (questions for a lawyer and an accountant; gates unless marked)
- [ ] C1 In what legal form will the business sell and sign contracts (company or sole proprietor), and is it registered? Ask a lawyer.
- [ ] C2 Tax registration and invoices for software services, and how our monthly fees must be invoiced (and any provincial service tax). Ask an accountant.
- [ ] C3 A business bank account (and a mobile wallet account if wanted) in the business name.
- [ ] C4 Terms of service for merchants, in plain English and Urdu, reviewed by a lawyer: what the service is, fees, refunds of our fees, what we do not do (we never hold customer money: brief 3.x), suspension (`docs/runbooks/08-shop-suspension.md`), liability, governing law.
- [ ] C5 Privacy policy in English and Urdu, reviewed by a lawyer: what we hold for merchants and for their customers, roles (the merchant decides about its customers; we process), AI use, providers we send data to (the AI providers, Meta), retention (for example webhook payloads blanked after 90 days, docs/03 section 30), deletion and export requests (`backend/src/modules/privacy/`), contact address.
- [ ] C6 Which Pakistani law applies to personal data today, and what it demands (breach notice, consent, storing data abroad: our database and providers are probably outside Pakistan). Ask a lawyer; do not rely on this document.
- [ ] C7 A short merchant guide on what the AI may and may not do, and that the merchant stays responsible for what is sent to its customers.
- [ ] C8 An acceptable use rule that follows Meta's commerce and business policies (what may be sold or sent). The WhatsApp account of a merchant can be banned for breaking them; say so in the terms.
- [ ] C9 (soft) A trademark check of the name "ChatDukan" and the domain names.
- [ ] C10 A data processing record for the first merchants, if a lawyer says it is needed.

## D. WhatsApp and Meta (the slow approvals: start early, do not wait for them to finish everything else)
Meta's process changes: confirm each step in Meta's current documents before relying on this list.
- [ ] D1 (gate) A Meta business account, verified as a business (documents; days to weeks).
- [ ] D2 (gate) A Meta app for ChatDukan in live mode, the WhatsApp product added, the webhook address (`/webhooks/whatsapp`) and the verify token set, the app secret copied to `WEBHOOK_SECRET_WHATSAPP`.
- [ ] D3 (gate) The permissions the app needs are approved (app review) and Embedded Signup is configured so a merchant can connect its own number (`META_EMBEDDED_SIGNUP_CONFIG_ID`).
- [ ] D4 (gate) A test merchant connected a real number end to end: a customer message arrives, the AI or merchant answers, a template message goes out.
- [ ] D5 (gate) Message templates (order confirmation, payment reminder, delivery update) written in Urdu, Roman Urdu and English, approved by Meta; the 24-hour window rule is respected by the send code.
- [ ] D6 Merchants understand Meta's own message pricing and display name rules (the merchant pays Meta; we never collect customer money).
- [ ] D7 (soft) Other channels (TikTok Shop, Apple Messages, Telegram, WeChat, VK, Instagram, Messenger, Shopify, WooCommerce, Sheets, email, SMS) are NOT in the launch (brief and docs/04): switched on one by one when approved.

## E. Money: our fees and our merchants' payments
- [ ] E1 (gate) The owner decided the plans, prices in PKR and limits (messages, AI calls, shops, staff): they are entered as plans and entitlements. Default from the brief: a prepaid monthly package with limits, and prepaid top-ups for extra use; no pay-later bills.
- [ ] E2 (gate) Which Pakistani gateway takes our fees (Safepay, XPay or PayFast: whichever approves a new software business and supports renewal), with recurring billing tested in practice. Until then, manual approval of an EasyPaisa payment from the admin panel.
- [ ] E3 (gate) What happens at the end of a package, at zero balance, and when a payment fails: written, and tested on staging.
- [ ] E4 (gate) Merchants' own payments: cash on delivery, manual wallet proof (EasyPaisa and similar) and the gateway link flow were tested with real small amounts by the owner. Refunds are human-approved (docs/05 section 8.5).
- [ ] E5 (gate) Couriers: which courier services are offered at launch, their accounts and API terms, a test booking and a tracking update. The delivery code is generic (brief phase 40); no Pakistani courier is confirmed in this repository. If none is ready, the merchant's own rider flow is the launch path.
- [ ] E6 Disputes: who handles a merchant's claim that we lost a payment, and what proof we keep (runbook 9).

## F. People and support
- [ ] F1 (gate) A named person is paged for S1 and S2 outside office hours, with a second person as backup (today only the owner).
- [ ] F2 (gate) A support address and a WhatsApp number for merchants, with answer-time promises written in the terms; a place where support notes live.
- [ ] F3 Help pages or a short video in Urdu for onboarding: connect WhatsApp, add products, set payment methods, read an order.
- [ ] F4 (soft) The missing admin tools (suspend a shop, a platform kill switch, a dead letter screen) are built or the SQL steps in the runbooks are practised by two people.
- [ ] F5 A status message template and a way to reach all merchants (email or WhatsApp broadcast to their own numbers, within Meta's rules).

## G. Soft launch plan (the owner decides the numbers)
Suggested, not decided:
1. **Week 0, private:** 3 to 5 friendly merchants, the owner and one helper watching every day. Success: no S1, every message answered or handed over, orders and payments agree with what the merchant sees.
2. **Weeks 1 to 3, limited:** up to 20 merchants by invitation. Watch the queue age, dead letters, AI cost per shop, support questions. Stop adding merchants for any S1 or repeated S2.
3. **Then open:** only when a full week had no S1, the backup drill was repeated, and the open items of docs/08 section 6 are closed or accepted in writing.
- [ ] G1 (gate) The owner chose the first merchants and the numbers for each step.
- [ ] G2 (gate) A written go/no-go meeting with this list in front of the owner and the second person. Anyone can say no.
- [ ] G3 (gate) A rollback plan: how to stop new signups (the country flag), stop AI (`AI_DISABLED_SCOPES`), pause one shop (runbook 8) and tell merchants.
- [ ] G4 Day 0, day 1 and day 7 checks: queue age, dead letters (`private.list_dead_letters`), backup present, cost report (`GET /v1/admin/company-ai/costs`), a test message end to end, support inbox empty.

## H. Open owner decisions found in the code and the brief
1. The automatic order limit of PKR 5,000 in the Pakistan pack (assumption, `shared/src/registry/packs/pk.ts`).
2. Whether engineer or only super_admin may switch a country on (phase 148).
3. Who is on call for S1 and S2.
4. The Pakistani gateway for our fees, and the plans and prices (E1, E2).
5. Whether the mobile apps are part of the launch (store publishing is phase 58) or the launch is web plus WhatsApp first.
6. Whether to build the missing admin tools before launch (F4).
7. The retention periods and legal notice duties (C5, C6).
8. The status column of the phase table in `PROJECT-BRIEF.md` looks out of date for rows 47 to 57 (they show Pending although that work is written in code, items 440 onward); rows 41 to 46 (Shopify, WooCommerce, Sheets, email, SMS, Instagram) really are pending and are after launch. Check the table against the item list before the go/no-go meeting.
