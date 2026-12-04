# CHANGES-phase-22E.md (WhatsApp, template picker and failure reasons)

Nothing was built, installed or run: no network, no database, no Meta app, no browser, no phone, no test runner. I did not even run a syntax parse this time. Everything below is read-through only.

Owner decision during this phase: the old 22E held two jobs. It was split in two. This report is the first half. Media download is now 22F.

## 1. What was built
1. Route `GET /v1/shops/:shopId/whatsapp/templates/approved` (messages.send). The older template list needs integrations.manage, so staff who may reply could not have used it. Service method `listApproved`. Registered in `isolation/registry.ts`.
2. Shared: `listApprovedWhatsAppTemplates`, hooks `useApprovedWhatsAppTemplates` and `useSendWhatsAppTemplate`, `needsTemplate` and `templateToRequest` (`whatsapp/picker.ts`), `failedReasonText` and `suggestsTemplate` (`whatsapp/failure.ts`).
3. Web and mobile inbox panels: `TemplatePicker` replaces the text box on a WhatsApp conversation outside the 24 hour window (choose template, one field per value, preview of the filled text, one idempotency key per press). The reason of a failed message is shown under its bubble.
4. English and Urdu texts: `conversations.failed.*`, `conversations.template.*`.
5. Tests written: `listApproved` cases in `whatsapp-templates/service.test.ts`, `shared/src/whatsapp/failure.test.ts`, `picker.test.ts`, `picker.guard.test.ts`.
6. Docs: brief (row 22E done, new row 22F, items 221 to 225, log), docs/02 section 45, docs/06 row. The 22D report moved to `docs/history/`.

No migration, no new table, no new job, no new dependency.

## 2. What was tested
Nothing ran.

## 3. What was NOT tested
Everything: typecheck, vitest, the HTTP isolation matrix with the new route, `next build`, the mobile bundle, a real screen, a real Meta call. Meta facts are still from public guides (brief items 203 to 218).

## 4. Open
- Brief items 221 to 225. The important ones: the approved list is only as fresh as the last "Check status", and staff without integrations.manage cannot press it (item 223); the old note under the text box ("a reply stays waiting until a channel is connected") is now misleading (item 224); Meta's error 131047 shown as "window closed" is unverified.
- Media download is NOT built. It is phase 22F: storage bucket, storage client, a migration that lets a message get its `media_id` once, the file delete job for erasure (item 154, a privacy blocker before real customers send media), and the service-role key on the server.
- Phases 17 to 22E are all unrun code (item 168). A first CI run will show errors from many phases at once.

Next: phase 22F.
