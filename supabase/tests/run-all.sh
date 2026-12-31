#!/usr/bin/env bash
# Runs every SQL check against a LOCAL Supabase database, in order. Usage:
#   supabase/tests/run-all.sh "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
# Each file runs in its own transaction and rolls back. A failed statement does NOT stop the file or the run: psql rolls back just
# that statement (ON_ERROR_ROLLBACK) and goes on, so ONE run lists every error of every file. The query result tables are thrown
# away (stdout); errors and notices (stderr) stay in the log. At the end the files with errors are listed and the exit code is 1.
# Note: an early failure can cause later ones (for example a row that was never inserted), so fix from the top of the list.
set -uo pipefail
url="${1:?usage: run-all.sh <connection string of a LOCAL database>}"
dir="$(cd "$(dirname "$0")" && pwd)"
failed=()
first=()
for f in isolation.sql account_security.sql audit_and_secrets.sql ai_governance.sql privacy.sql onboarding.sql settings.sql catalog.sql catalog_import.sql inventory.sql public_catalog.sql webhooks.sql job_queue.sql logistics.sql customers.sql realtime.sql web_chat.sql whatsapp_connection.sql whatsapp_send.sql whatsapp_templates.sql media_storage.sql notifications.sql notification_delivery.sql ai_gateway.sql ai_agent_runs.sql ai_assistant_threads.sql ai_shop_context.sql ai_memory_items.sql ai_action_proposals.sql ai_proposal_sweep.sql ai_proposal_signals.sql platform_reports_costs.sql platform_ops_views.sql platform_ai_runs.sql platform_gateway.sql platform_report_job.sql platform_admin_api.sql orders.sql payments.sql refunds.sql deliveries.sql ai_reports.sql ai_recommendations.sql ai_recommendation_decisions.sql ai_notes.sql ai_request_human.sql ai_count_correct.sql followup_tasks.sql ai_price_change.sql refund_ai_request_unique.sql ai_audio.sql ai_run_conversation.sql image_analysis.sql prompt_versions.sql product_aliases.sql isolation_suite.sql feature_flags.sql feature_flags_admin.sql account_deletion.sql account_erase.sql shop_running.sql telegram_bot_unique.sql courier_booking.sql delivery_exceptions.sql logistics_agent_kind.sql logistics_advice.sql external_refs.sql shopify_sync.sql shopify_order_exports.sql plans_admin.sql billing_events.sql usage_topups.sql topup_packs.sql billing_flow.sql admin_ai.sql admin_suspend.sql admin_jobs.sql support_access.sql admin_ai_runs.sql admin_health.sql health_alerts.sql admin_ai_usage.sql shop_country.sql platform_prompts.sql admin_ai_setup.sql admin_ai_platform_agent.sql admin_ai_fx_rates.sql cashflow_ledger.sql; do
  echo "== $f"
  err="$(mktemp)"
  rc=0
  psql "$url" -v ON_ERROR_STOP=0 -v ON_ERROR_ROLLBACK=on -q -f "$dir/$f" >/dev/null 2>"$err" || rc=$?
  cat "$err"
  if [ "$rc" -ne 0 ] || grep -q "ERROR:" "$err"; then
    failed+=("$f")
    first+=("$(grep -m1 "ERROR:" "$err" | sed "s#^psql:.*/tests/##" | cut -c1-170)")
  fi
  rm -f "$err"
done
if [ "${#failed[@]}" -ne 0 ]; then
  echo "SQL checks FAILED in: ${failed[*]}"
  echo "First error of each file:"
  printf '%s\n' "${first[@]}"
  exit 1
fi
echo "all SQL checks passed"
