#!/usr/bin/env bash
# Runs every SQL check against a LOCAL Supabase database, in order. Usage:
#   supabase/tests/run-all.sh "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
# Each file runs in its own transaction and rolls back. Stops at the first failure.
set -euo pipefail
url="${1:?usage: run-all.sh <connection string of a LOCAL database>}"
dir="$(cd "$(dirname "$0")" && pwd)"
for f in isolation.sql account_security.sql audit_and_secrets.sql ai_governance.sql privacy.sql onboarding.sql settings.sql catalog.sql catalog_import.sql inventory.sql public_catalog.sql webhooks.sql job_queue.sql logistics.sql customers.sql realtime.sql web_chat.sql whatsapp_connection.sql whatsapp_send.sql whatsapp_templates.sql isolation_suite.sql; do
  echo "== $f"
  psql "$url" -v ON_ERROR_STOP=1 -q -f "$dir/$f"
done
echo "all SQL checks passed"
