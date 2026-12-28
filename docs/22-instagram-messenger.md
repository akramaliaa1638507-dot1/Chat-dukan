# Instagram and Messenger (old 46)

Phases (estimate): 220 rules (written), 221 database and receive (written; migration 84), 222 send (written; merchant replies only, no AI replies), 223 connect API (written; paste a Page access token, no Facebook login button), 224 web screen (written), 225 phone screen (written).

- Payload: `object` is `page` or `instagram`; messages are in `entry[].messaging[]`. Echoes of our own messages are skipped.
- Replies only within 24 hours of the person's last message. Meta allows up to 7 days for ad-started chats (changelog, 28 Sep 2026); not used.
- Text only in the first version.

NOT checked yet: app review, business verification, permissions per channel, signature header (check in 221), data rules.
