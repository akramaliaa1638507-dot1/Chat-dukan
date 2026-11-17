# CHANGES-phase-22B.md (WhatsApp, connecting a number)

Nothing was built, installed or run: no network, no database, no Meta app, no browser. Only a plain syntax parse of every TypeScript file was done. No vitest file, no typecheck, no SQL.

## The split of phase 22
22A receive (done). 22B connect (this). 22C sending. 22D templates and media.

## 1. What was built
1. Migration 20 `supabase/migrations/20261117120000_whatsapp_number_unique.sql`: a WhatsApp number belongs to one shop at a time. SQL check `supabase/tests/whatsapp_connection.sql` (added to `run-all.sh`).
2. `backend/src/modules/whatsapp-connection/`: `graph.ts` (three Meta calls, time limit, no secret in any error), `repo.ts`, `service.ts` (the order of work is in the file's comment and in docs/02 section 42), tests, guard.
3. `backend/src/routes/whatsapp-connection.ts`, the isolation registry, `app.ts`, `server.ts` (on only when `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_GRAPH_VERSION`, the app secret and the secrets keys are all set), `config.ts`, `.env.example`.
4. Shared: schema `whatsapp.ts`, `api/whatsapp-endpoints.ts`, hook `use-whatsapp.ts`, the place `whatsapp` in the menu (web and mobile), texts in English and Urdu (also the five error codes), tests.
5. Web: `frontend/app/dashboard/whatsapp/page.tsx`, `frontend/app/whatsapp-panel.tsx` (Meta's sign-up window).
6. Mobile: `mobile/src/components/whatsapp-panel.tsx` (read only) and the case in `mobile-shell.tsx`.
7. Docs: brief (rows 22B to 22D, items 208 to 211, log), docs/02 section 42, docs/06. The 22A report moved to docs/history.

## 2. What was tested
Syntax only.

## 3. What was NOT tested
Everything else. Meta's facts come from public guides (item 209). The sign-up window needs a Meta app, an HTTPS domain and business verification, which do not exist yet.

## 4. Open
Brief items 208 to 211. Biggest: disconnect, phone registration and the POST route's HTTP test are not built.

Next: phase 22C (sending).
