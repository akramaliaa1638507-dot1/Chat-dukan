# Phase 115 (old name 39, part 1): delivery and cash on delivery rules

Date: 2026-12-12. Owner wrote: "Next". Pure code: no migration, no service, no route, no screen.

Old phase 39 (delivery and the rider screen) did not fit one reply, so it is split in four: 115 rules (this), 116 tables, triggers and privacy (migration 49), 117 service and routes, 118 screens. Later numbers moved forward by 1.

## 1. What was built

- `shared/src/deliveries/states.ts`: the eight status words of the courier machine, two methods (own rider, courier), actors (merchant, rider, system), 29 moves, `checkDeliveryTransition`, failure reason codes, cash on delivery checks, the events a move writes.
- Rules: a delivery never moves backwards. An own rider moves step by step and only his own delivery. A courier delivery is moved by the system and may skip forward. With cash on delivery, `delivered` needs the collected cash recorded first. The AI never moves a delivery.
- docs/02 section 76, docs/06 row 115, brief item 436.
- Tests: rules, contract test against docs/02, a test that the table is exactly the pairs of the courier machine.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): 96 of 96 (new tests plus the earlier rule and contract tests that read docs/02). Strict typecheck of the new files: no error.

## 3. What was NOT tested

Real vitest, lint, knip, any SQL.

## 4. Problems still open

- Please read the move table in docs/02 section 76 (derived, not given).
- Must a rider prove delivery (a customer code or a photo)? Now: no, the rider's tap is enough.
- May the merchant mark `delivered` for his rider? Now: yes.
- How many delivery attempts before a delivery stays failed? Nothing is built for it.
- Nothing from phases 39 to 115 has run in CI or on a database.
