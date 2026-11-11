# CHANGES phase 3

## 1. What was built
- Registries in `shared/src/registry`: 10 countries, 10 languages (direction, UI status, AI level), 10 currencies (minor units), money schema and display formatting.
- Country packs: data plus a small module each. Pakistan has its own mobile-number rule, the others use generic E.164. Default sets (`getMerchantDefaults`) combine global defaults and the pack.
- i18n (`@chatdukan/shared/i18n`): i18next and react-i18next, one instance per provider, English and Urdu files, error-code messages, RTL direction.
- Backend: `ENABLED_COUNTRIES` setting (default `PK`, refuses unknown codes), `GET /v1/config/countries`, `isCountryEnabled` helper for later phases. 3 new backend tests.
- Web and mobile: language switcher and country list screens, RTL (`<html dir>` on web, `direction` style on mobile), device language used only as a suggestion.
- Tests in `shared`: registry consistency for every country, defaults match schema, Pakistan phone rules, language detection, money schema, translation key parity, product name equals `mobile/app.json`.
- Docs: docs/02 section 19, brief sections 7, 8, 9, 10.

## 2. What was tested
- Nothing was run. Checked by reading only: JSON validity, relative import extensions.

## 3. What was NOT tested
- Not installed, built, typechecked, linted or run (all tests above are written, not executed). Phase 2 CI result was not reported either.
- i18next 24 option `initImmediate`, `react-i18next` 15, `expo-localization` 17 versions are from memory.
- RTL on web and on a real phone was never seen. Urdu strings are unreviewed.
- Country facts (calling codes, time zones, native names) and provisional defaults are general knowledge.

## 4. Problems still open
- Confirm or change the defaults listed in brief section 7, item 12.
- Native-speaker review of Urdu text; font choice for Urdu.
- Phase 2 CI result still needed. If it fails, that is a fix patch before phase 4.
- Owner's computer question (brief section 9, item 11).
