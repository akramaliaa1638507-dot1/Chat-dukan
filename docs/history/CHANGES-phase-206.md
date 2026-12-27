# Phase 206: email replies

## Built
- Send job for merchant replies, worker wiring, `EMAIL_INBOUND_DOMAIN`, optional sender address in the SendGrid sender.

## Tested
- Node smoke run of the send handler with fakes.

## NOT tested
- Vitest, typecheck, lint, SendGrid. CI for 183 to 206, migrations 72 to 79.

## Open
- Nothing creates shop addresses or email conversations yet (207). Fixed subject, no reply threading headers.
