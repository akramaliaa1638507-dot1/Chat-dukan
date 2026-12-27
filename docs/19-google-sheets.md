# Google Sheets (old phase 43)

One way only: orders are copied to a sheet. ChatDukan stays the record. No customer name or phone in the sheet.
Products from a sheet are NOT built: the merchant can download the sheet as CSV and use the import.

| Phase | What | State |
|---|---|---|
| 200 | Connect Google (API) | written, not run |
| 201 | Write orders: on connect, then hourly (migration 78) | written, not run |
| 202 | Web screen and `/google-sheets/callback` | written, not run |
| 203 | Phone screen (Google is finished in the browser) | written, not run |

## Phase 200 (no migration: `integration_accounts` already allows `sheet`)

Scope `drive.file` only. Only the refresh token is stored (encrypted). Disconnect also revokes at Google; Google revokes the
whole grant, so a second shop connected with the SAME Google account will need to connect again.

Google Cloud setup (owner): enable the Google Sheets API, create an OAuth client of type Web application, redirect URI
`<WEB_ORIGIN>/google-sheets/callback`. An External app left in "Testing" gets refresh tokens that expire after 7 days.

## Phase 201 (migration 78)

The newest 1000 orders (accepted or later, and cancelled) are written over `Orders!A1:F1001`, on connect and every hour.
Older ones leave the sheet. Anything typed in A to F is replaced; other columns and tabs are not touched, but notes beside a
row will not stay beside their order. Headings and statuses are English. A deleted sheet is created again.
Problems: `reconnect_needed` (status error), `sheet_refused`, `sheet_changed` (status stays connected, retried hourly).
