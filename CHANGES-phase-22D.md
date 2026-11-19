# CHANGES-phase-22D.md (WhatsApp, templates)

Nothing was built, installed or run: no network, no database, no Meta app, no browser. Only a plain syntax parse of every TypeScript file was done. No vitest file, no typecheck, no SQL.

## 1. What was built
1. Migration 22 `supabase/migrations/20261119120000_whatsapp_templates.sql`: table `whatsapp_templates` (row level security like the other tenant tables; no delete) and `messages.template_id` / `template_params`. SQL check `supabase/tests/whatsapp_templates.sql` (in `run-all.sh`); the table is also in `isolation_suite.sql` and `isolation/registry.ts`.
2. `modules/whatsapp-templates/`: repo, status map, service (list, create, sync), tests, guard. New Graph calls `createTemplate`, `listTemplates`, `sendTemplate`.
3. Routes `GET`/`POST /v1/shops/:shopId/whatsapp/templates`, `POST .../templates/sync`, `POST .../whatsapp/conversations/:id/template`, in the isolation registry.
4. `conversations/service.ts` refactored: text and template replies share one function (`storeReply`); new `sendTemplate` (approved, same number, right number of values).
5. `send.ts` sends a template with no window check, only while approved.
6. Shared: `whatsapp/template.ts` (placeholder rules), schemas, endpoints, hooks, texts in English and Urdu (also the new error codes).
7. Web: templates panel on `/dashboard/whatsapp` (list, check status, create). Mobile: read only list.
8. Docs: brief (rows 22D and 22E, items 216 to 220, log), docs/02 section 44, docs/06. The 22C report moved to docs/history.

## 2. What was tested
Syntax only.

## 3. What was NOT tested
Everything else. Meta's facts come from public guides (item 218).

## 4. Open
Brief items 216 to 220. Important: there is no template button in the inbox screens yet (only the API sends a template); template status is learned by the button "Check status", not by webhook; templates made in Meta's manager are not imported.

Next: phase 22E (inbox template picker and the reason of a failed message, then downloading customers' media).
