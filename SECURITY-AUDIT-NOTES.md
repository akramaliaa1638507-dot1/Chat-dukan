# Dependency audit notes

CI job "Dependency audit (advisory)" runs `pnpm audit --prod --audit-level=high`. The advisories below are ignored in the root
`package.json` (`pnpm.auditConfig.ignoreGhsas`). Review this list when Expo is upgraded and remove entries that are fixed.

| Advisory | Package | Why it is ignored |
| --- | --- | --- |
| GHSA-5p2g-fcmc-qvqq, GHSA-w3rx-r6r6-pgpr | image-size 1.2.1 (via Expo / Metro) | Fix is only in 2.0.3 or later, a new major version. Metro calls it as a function and 2.x changed the export, so forcing it can break the mobile bundle. Metro runs on the developer machine and CI, on the project's own image files. It is not shipped in the app. |
| GHSA-qr28-fpjm-wq7f | decode-uri-component 0.2.2 (via expo-router, query-string 7) | Fix is 0.5.1, but query-string 7 loads it with `require` and 0.5.x needs a compatibility patch. Forcing it can break the mobile bundle. Impact is slow parsing of a malformed URL on one device. |
| GHSA-fc5q-39xc-vjpf | picomatch 4.0.7 (via Expo CLI, sucrase) | The audit shows no patched version yet. Used by build tooling on glob patterns written by the project, not by users. |

Fixed by an override in the root `package.json`: `postcss` is forced to `^8.5.18` (GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849).
Same major version, so the change is small. The "Mobile bundle" CI job shows whether it broke anything.
