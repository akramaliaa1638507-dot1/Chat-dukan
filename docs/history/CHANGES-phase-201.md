# Phase 201: orders to Google Sheets

## Built
- Sheet "ChatDukan orders" created on first write; newest 1000 orders, on connect and every hour. Written as plain values (no formulas), no customer data.
- Migration 78: worker may read the shop time zone; page function for the hourly job `maintenance.google_sheets_sync`.
- `sheet_url` in the connection state for the screen of 202. Tests written: `sync.test.ts`.

## Tested
- Parse (syntax) check of the changed files with `tsc --noResolve`. Nothing else.

## NOT tested
- Typecheck, vitest, lint, build, migration 78, any call to Google. CI for 183 to 201, migrations 72 to 77.

## Open
- Orders older than the newest 1000 leave the sheet.
- A change shows up to an hour late.
- Still no screen, so a merchant cannot connect (202).
