# Phase 169: Telegram screens (no migration, no route). NOT RUN (syntax parse only).
New: frontend/app/telegram-panel.tsx, frontend/app/dashboard/telegram/page.tsx, mobile/src/components/telegram-panel.tsx, shared/src/api/telegram-endpoints.ts, shared/src/hooks/use-telegram.ts, backend/src/telegram-screens.guard.test.ts
Changed: shared/src/{api/index.ts,hooks/index.ts,navigation/nav.ts,navigation/nav.test.ts,whatsapp/failure.ts,whatsapp/failure.test.ts,i18n/resources/en.ts,i18n/resources/ur.ts}, mobile/src/components/mobile-shell.tsx, backend/src/modules/telegram/{send.ts,send.test.ts}, docs/14-telegram.md, PROJECT-BRIEF.md, this file.
The whole Telegram feature (165 to 169) has never run. Keep PUBLIC_API_URL unset on the live system until the real run and a test bot have passed.
