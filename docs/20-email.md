# Email channel (old 44)

Phases: 204 rules (written), 205 database (migration 79, written), 206 sending replies (written), 207 inbound parsing and secret check (written, not registered), 208 route, shop lookup (migration 80), messages (written), 209 address API (written), 210 web screen (written), 211 phone screen (written).

Assumption (owner to confirm): each shop gets an address on a ChatDukan subdomain; SendGrid for sending and receiving.

Rules: one thread per DKIM-authenticated sender; unsigned mail goes to a separate unverified thread (no reply token); automated and bulk mail is never answered; email never proves identity, so no order details are sent automatically.

Open: the domain and its MX records; the exact shape of SendGrid's inbound DKIM result (verify in 207); addresses with non-Latin characters are refused; sending limits per shop (shared domain reputation).

Limits of 207: mail over 1 MiB (most attachments) is refused; HTML-only mail is dropped; non UTF-8 text may be garbled; a mail to two shops reaches only the first.

208: setup is WEBHOOK_SECRET_EMAIL and the URL https://user:password@HOST/webhooks/email. AI never answers email. Rate limits are those of the inbound door.
