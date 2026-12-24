// Phase 157: the store PREFLIGHT for the phone app. Plain Node, no packages.
//   node scripts/store/preflight.mjs            prints blockers and warnings; exit 1 when there is any blocker
// It reads mobile/app.json, mobile/eas.json, mobile/package.json and a few repository files. It is NOT run in CI on purpose (today it has blockers, which is true): run it before every store submission.
// A blocker means a store will probably reject the app or the owner cannot publish yet. The list of what the stores require is in docs/12-store-publishing.md and was written from general knowledge without network: verify it against the stores' current rules.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Native modules that make a store ask for a permission or a privacy answer. If one is installed, docs/12 must name it.
const PERMISSION_MODULES = [
  "expo-camera",
  "expo-image-picker",
  "expo-notifications",
  "expo-av",
  "expo-audio",
  "expo-location",
  "expo-contacts",
  "expo-media-library",
  "expo-document-picker",
  "expo-tracking-transparency",
];
const IDS = ["S1", "S2", "S3", "S6", "S8", "S9", "S10", "S11", "S12"];

export function preflight(root) {
  const blockers = [];
  const warnings = [];
  const block = (id, text) => blockers.push({ id, text });
  const warn = (id, text) => warnings.push({ id, text });
  const read = (p) => readFileSync(join(root, p), "utf8");
  const json = (p) => JSON.parse(read(p));

  let app;
  try {
    app = json("mobile/app.json").expo;
  } catch {
    block("S0", "mobile/app.json is missing or is not valid JSON");
    return { blockers, warnings };
  }
  const reverseDomain = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*)+$/;
  for (const [where, value] of [
    ["ios.bundleIdentifier", app.ios?.bundleIdentifier],
    ["android.package", app.android?.package],
  ]) {
    if (typeof value !== "string" || !reverseDomain.test(value))
      block("S1", `${where} is missing or is not a reverse-domain name`);
    else if (value.startsWith("com.example."))
      block(
        "S1",
        `${where} is still the placeholder "${value}". Choose the final one (it cannot be changed after publishing).`,
      );
  }
  if (!app.icon || !existsSync(join(root, "mobile", app.icon)))
    block(
      "S2",
      "expo.icon is not set, or the file does not exist (a 1024 by 1024 PNG without transparency is required by the App Store)",
    );
  const adaptive = app.android?.adaptiveIcon?.foregroundImage;
  if (!adaptive || !existsSync(join(root, "mobile", adaptive)))
    block("S3", "android.adaptiveIcon.foregroundImage is not set, or the file does not exist");
  if (typeof app.name !== "string" || app.name.length === 0 || app.name.length > 30)
    block("S9", "the app name must be 1 to 30 characters (both stores)");
  if (!/^\d+\.\d+\.\d+$/.test(String(app.version ?? "")))
    block("S10", "expo.version must look like 1.0.0");
  else if (String(app.version).startsWith("0."))
    warn("S10", `the version is ${app.version}; a first public release is normally 1.0.0`);

  // Sign-in accounts can be created in the app, so both stores require an account deletion path started from the app. Looked for by name.
  const appTs = existsSync(join(root, "backend/src/app.ts")) ? read("backend/src/app.ts") : "";
  const mobileSrc = existsSync(join(root, "mobile/src/components"))
    ? ["account-panel.tsx", "account-deletion-panel.tsx"]
        .map((f) =>
          existsSync(join(root, "mobile/src/components", f))
            ? read(`mobile/src/components/${f}`)
            : "",
        )
        .join("\n")
    : "";
  if (!/account-deletion|\/me\/delete|delete-account/.test(appTs))
    block(
      "S6",
      "there is no route that lets a signed-in person delete their own account (the stores require one; docs/12 section 3)",
    );
  else if (!/delete.?account|deleteAccount|account.?deletion/i.test(mobileSrc))
    block(
      "S6",
      "the API can delete an account but the phone app does not offer it in the account panel",
    );

  let eas = {};
  try {
    eas = json("mobile/eas.json");
  } catch {
    block("S8", "mobile/eas.json is missing or is not valid JSON");
  }
  if (eas.cli && eas.cli.appVersionSource !== "remote")
    warn("S8", 'eas.json: set "appVersionSource": "remote" so build numbers are kept by EAS');
  if (eas.build && eas.build.production && eas.build.production.autoIncrement !== true)
    warn(
      "S8",
      "eas.json: build.production.autoIncrement should be true (each store upload needs a higher build number)",
    );

  const pkg = json("mobile/package.json");
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const doc = existsSync(join(root, "docs/12-store-publishing.md"))
    ? read("docs/12-store-publishing.md")
    : "";
  for (const m of PERMISSION_MODULES) {
    if (deps[m] && !doc.includes(`\`${m}\``))
      block(
        "S11",
        `${m} is installed, so a store will ask about its permission or data use; name it in docs/12 section 6 (privacy answers) first`,
      );
  }
  if (!app.ios?.infoPlist || app.ios.infoPlist.ITSAppUsesNonExemptEncryption === undefined)
    warn(
      "S12",
      "ios.infoPlist.ITSAppUsesNonExemptEncryption is not set: Apple asks the export-compliance question at every upload. It is a legal statement: the owner decides (docs/12 section 7).",
    );
  return { blockers, warnings };
}

export const CHECK_IDS = IDS;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.argv[2] ?? ".";
  const { blockers, warnings } = preflight(root);
  for (const b of blockers) console.log(`BLOCKER ${b.id}: ${b.text}`);
  for (const w of warnings) console.log(`warning ${w.id}: ${w.text}`);
  console.log(`\n${blockers.length} blockers, ${warnings.length} warnings.`);
  process.exit(blockers.length === 0 ? 0 : 1);
}
