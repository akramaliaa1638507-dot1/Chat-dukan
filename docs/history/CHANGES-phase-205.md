# Phase 205: email database

## Built
- Migration 79 (`email_addresses`), isolation registry and data map entries.
- Fixed phase 204 threading rule to fit "one conversation per identity".

## Tested
- Node smoke check of `senderIdentity` only.

## NOT tested
- Migration, vitest, typecheck, lint. CI for 183 to 205, migrations 72 to 79.

## Open
- No SQL test or isolation suite case for the new table yet (207). Domain not chosen.
