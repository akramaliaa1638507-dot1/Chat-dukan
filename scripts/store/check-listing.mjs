// Phase 158: checks the store listing texts (docs/store/listing.json) and the store assets (docs/store/assets). Plain Node, no packages.
//   node scripts/store/check-listing.mjs            texts and assets; TODO placeholders and missing assets are warnings
//   node scripts/store/check-listing.mjs --final    the same, but every TODO and every missing asset is a BLOCKER (run before a submission)
// The limits below come from general knowledge, written without network: verify them in App Store Connect and Play Console, and change them here when a store says otherwise.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const LIMITS = {
  app_name: 30, // both stores
  apple_subtitle: 30,
  apple_promotional_text: 170,
  apple_keywords: 100, // comma separated, commas count
  apple_description: 4000,
  play_short_description: 80,
  play_full_description: 4000,
  whats_new: 4000,
};
export const REQUIRED_LOCALES = ["en-US", "ur"];
const TEXT_FIELDS = [
  "apple_subtitle",
  "apple_promotional_text",
  "apple_keywords",
  "apple_description",
  "play_short_description",
  "play_full_description",
  "whats_new",
];
const URL_FIELDS = ["privacy_policy", "support", "marketing", "account_deletion_web"];
const len = (s) => Array.from(s).length; // characters, not bytes: Urdu counts one per letter

export function checkListing(root, { final = false } = {}) {
  const blockers = [];
  const warnings = [];
  const block = (m) => blockers.push(m);
  const todo = (m) => (final ? blockers : warnings).push(`TODO left: ${m}`);
  let doc;
  try {
    doc = JSON.parse(readFileSync(join(root, "docs/store/listing.json"), "utf8"));
  } catch {
    return { blockers: ["docs/store/listing.json is missing or is not valid JSON"], warnings };
  }
  if (
    typeof doc.app_name !== "string" ||
    len(doc.app_name) === 0 ||
    len(doc.app_name) > LIMITS.app_name
  )
    block(`app_name must be 1 to ${LIMITS.app_name} characters`);
  for (const f of URL_FIELDS) {
    const v = doc.urls?.[f];
    if (typeof v !== "string") block(`urls.${f} is missing`);
    else if (v.includes("TODO")) todo(`urls.${f}`);
    else if (!/^https:\/\/[^\s]+$/.test(v)) block(`urls.${f} must be an https address`);
  }
  if (typeof doc.review_notes !== "string") block("review_notes is missing");
  else if (doc.review_notes.includes("TODO")) todo("review_notes");
  for (const loc of REQUIRED_LOCALES) {
    const t = doc.locales?.[loc];
    if (!t) {
      block(`locale ${loc} is missing`);
      continue;
    }
    for (const f of TEXT_FIELDS) {
      const v = t[f];
      if (typeof v !== "string" || v.trim() === "") {
        block(`${loc}.${f} is missing or empty`);
        continue;
      }
      if (v.includes("TODO")) todo(`${loc}.${f}`);
      const max = LIMITS[f];
      if (max && len(v) > max) block(`${loc}.${f} is ${len(v)} characters; the limit is ${max}`);
    }
    // Apple keywords: comma separated, no spaces around commas (a space wastes the limit), no empty items.
    const kw = t.apple_keywords;
    if (
      typeof kw === "string" &&
      (/\s,|,\s/.test(kw) || kw.split(",").some((k) => k.trim() === ""))
    )
      block(`${loc}.apple_keywords: no spaces around commas and no empty items`);
  }
  // The same shop name must not be claimed as endorsed: the descriptions must say the product is separate from WhatsApp and Meta.
  for (const loc of REQUIRED_LOCALES) {
    for (const f of ["apple_description", "play_full_description"]) {
      const v = doc.locales?.[loc]?.[f];
      if (
        typeof v === "string" &&
        !/not made by or endorsed by WhatsApp or Meta|واٹس ایپ یا میٹا نے نہیں بنایا/.test(v)
      )
        block(`${loc}.${f} must say the app is not made by or endorsed by WhatsApp or Meta`);
    }
  }
  return { blockers, warnings };
}

// PNG: 8 byte signature, then the IHDR chunk: width (4 bytes) and height (4 bytes) at offset 16 and 20; the colour type is the byte at offset 25 (4 and 6 carry an alpha channel).
function pngInfo(path) {
  const b = readFileSync(path);
  if (b.length < 26 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a)
    return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colourType: b[25] };
}

export function checkAssets(root, { final = false } = {}) {
  const blockers = [];
  const warnings = [];
  const missing = (m) => (final ? blockers : warnings).push(`missing: ${m}`);
  const dir = join(root, "docs/store/assets");
  const need = [
    ["icon-1024.png", 1024, 1024, "App Store icon: no transparency"],
    ["play-icon-512.png", 512, 512, "Play Store icon"],
    ["feature-graphic-1024x500.png", 1024, 500, "Play Store feature graphic"],
  ];
  for (const [file, w, h, what] of need) {
    const p = join(dir, file);
    if (!existsSync(p)) {
      missing(`${file} (${what})`);
      continue;
    }
    const info = pngInfo(p);
    if (!info) blockers.push(`${file} is not a PNG file`);
    else {
      if (info.width !== w || info.height !== h)
        blockers.push(`${file} is ${info.width} by ${info.height}; it must be ${w} by ${h}`);
      if (file === "icon-1024.png" && (info.colourType === 4 || info.colourType === 6))
        blockers.push(
          "icon-1024.png has an alpha channel (transparency): the App Store icon must not",
        );
    }
  }
  for (const loc of REQUIRED_LOCALES) {
    const sd = join(dir, "screenshots", loc);
    const files = existsSync(sd)
      ? readdirSync(sd)
          .filter((f) => f.endsWith(".png"))
          .sort()
      : [];
    if (files.length < 2)
      missing(`screenshots/${loc}: at least 2 PNG files (the stores take 2 to 8 for a phone)`);
    else if (files.length > 8)
      blockers.push(`screenshots/${loc} has ${files.length} files; use at most 8`);
    const sizes = new Set();
    for (const f of files) {
      const info = pngInfo(join(sd, f));
      if (!info) blockers.push(`screenshots/${loc}/${f} is not a PNG file`);
      else sizes.add(`${info.width}x${info.height}`);
    }
    if (sizes.size > 1)
      blockers.push(
        `screenshots/${loc} have different sizes (${[...sizes].join(", ")}); use one size per set`,
      );
  }
  return { blockers, warnings };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const final = process.argv.includes("--final");
  const root = process.argv.find((a, i) => i >= 2 && !a.startsWith("--")) ?? ".";
  const a = checkListing(root, { final });
  const b = checkAssets(root, { final });
  const blockers = [...a.blockers, ...b.blockers];
  const warnings = [...a.warnings, ...b.warnings];
  for (const x of blockers) console.log(`BLOCKER ${x}`);
  for (const x of warnings) console.log(`warning ${x}`);
  console.log(
    `\n${blockers.length} blockers, ${warnings.length} warnings${final ? " (final mode)" : ""}.`,
  );
  process.exit(blockers.length === 0 ? 0 : 1);
}
