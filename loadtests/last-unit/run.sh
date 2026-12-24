#!/usr/bin/env bash
# Phase 151, scenario (b) of docs/03 section 12 item 8: 100 clients try to take the LAST unit at the same moment. Exactly one must win and the stock must never go below zero.
# It talks to the STAGING DATABASE directly with pgbench (comes with PostgreSQL), because the invariant lives in the database and one machine cannot push 100 orders through the HTTP limits
# (600 requests a minute per address). Written without a database: NOT run yet.
#
#   DATABASE_URL=postgres://... SHOP_ID=<uuid> VARIANT_ID=<uuid> loadtests/last-unit/run.sh
#   Optional: CLIENTS (default 100), ROUNDS (default 3: each client tries 3 times)
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL (staging only)}"
: "${SHOP_ID:?set SHOP_ID}"
: "${VARIANT_ID:?set VARIANT_ID}"
CLIENTS="${CLIENTS:-100}"
ROUNDS="${ROUNDS:-3}"
UUID='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
[[ "$SHOP_ID" =~ $UUID ]] || { echo "SHOP_ID is not a lower-case uuid" >&2; exit 2; }
[[ "$VARIANT_ID" =~ $UUID ]] || { echo "VARIANT_ID is not a lower-case uuid" >&2; exit 2; }
[[ "$CLIENTS" =~ ^[0-9]+$ && "$ROUNDS" =~ ^[0-9]+$ ]] || { echo "CLIENTS and ROUNDS must be numbers" >&2; exit 2; }

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$(mktemp)"
trap 'rm -f "$script"' EXIT
sed -e "s/__SHOP_ID__/$SHOP_ID/g" -e "s/__VARIANT_ID__/$VARIANT_ID/g" "$dir/reserve.pgbench" > "$script"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v shop="$SHOP_ID" -v variant="$VARIANT_ID" -f "$dir/setup.sql"
jobs=$(( CLIENTS < 8 ? CLIENTS : 8 ))
pgbench -n -c "$CLIENTS" -j "$jobs" -t "$ROUNDS" -f "$script" "$DATABASE_URL"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v shop="$SHOP_ID" -v variant="$VARIANT_ID" -f "$dir/verify.sql"
echo "Pass only if exactly_one_won and never_negative are both t."
