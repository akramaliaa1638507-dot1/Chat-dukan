# shared

Shared by backend, web and mobile (package `@chatdukan/shared`):

- `src/schemas`: Zod schemas, the single source of truth for API shapes. Types come from `z.infer`.
- `src/api`: one typed API client. Every response is parsed with its schema.
- `src/hooks`: TanStack Query hooks and the `ApiClientProvider`. Import from `@chatdukan/shared/hooks` (separate entry so the backend never loads React).
- `src/registry`: countries, languages, currencies, country packs (data plus a small module each), default sets, money formatting. Adding a country means adding data and, if needed, a pack module; core code stays unchanged.
- `src/i18n` (entry `@chatdukan/shared/i18n`): i18next and react-i18next, translation files, `I18nProvider`, RTL direction, error-code messages. Every UI language in the registry needs a complete translation file (a test checks this).
- `src/config.ts`: product name (the only place it lives; `mobile/app.json` is checked against it by a test).

Rules: no Node-only or browser-only code here (it must run in Node, Next.js and React Native). No UI components here (shadcn/Radix do not run on React Native). Built to `dist/` with `tsc`; other packages depend on the built output, so Turborepo builds this first.

