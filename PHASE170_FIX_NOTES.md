# Phase 170 SQL CI repair notes

This ZIP contains a source-level repair pass for the Supabase database failures reported by CI in PR #162.

## What changed

- Restored the outgoing WhatsApp `external_message_id` write-once guard that was overwritten by the later media-storage migration.
- Corrected delivery transition matching where `requested -> assigned` is valid for both courier/system and own-rider/merchant paths.
- Corrected the Phase 170 courier-booking fixtures to satisfy `deliveries_requested_by_pair`; this was the first failure in that test and caused later job/tracking assertions to cascade.
- Fixed the AI price-change worker path so a previously human-approved proposal is applied under its approver context for the protected variant update, then restores the worker actor context; the audit record remains attributed to AI and records the approver.
- Removed unintended broad table access on AI recommendations and extension statistics metadata.
- Fixed feature-flag history timestamps so successive changes in one transaction are not all stamped with the same transaction timestamp.
- Corrected fixture prerequisites for cancellation reasons, confirmed-payment timestamps, conversation/customer/channel foreign keys, and catalog seed writes.
- Aligned tests with the documented custom SQLSTATEs and corrected the order-event count (one opening event plus three actual status moves).
- Updated the platform-admin API test to read restricted cost data through its security-definer listing function rather than directly reading the closed table.

## Validation status

The uploaded CI log was used as the failure basis. The source and fixtures were statically reviewed after editing. This environment does not have PostgreSQL, `psql`, Docker, or a Supabase database connection, so `supabase/tests/run-all.sh` could not be executed here. Therefore this ZIP is **not certified green** yet. Run the full database test suite against the same configured Supabase test database and inspect any newly exposed failures before merging.

Original ZIP left unchanged.
