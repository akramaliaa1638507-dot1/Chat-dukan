import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 158: tests the store listing and asset checker (scripts/store/check-listing.mjs) on made-up folders, and keeps the real draft inside the limits.
// The real listing still has TODO placeholders and no assets: that is only a warning in draft mode, so this test does not need them filled.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
type Res = { blockers: string[]; warnings: string[] };
type Mod = {
  checkListing: (r: string, o?: { final?: boolean }) => Res;
  checkAssets: (r: string, o?: { final?: boolean }) => Res;
  LIMITS: Record<string, number>;
};
const load = async () =>
  (await import(pathToFileURL(resolve(root, "scripts/store/check-listing.mjs")).href)) as Mod;

const realListing = () =>
  JSON.parse(readFileSync(resolve(root, "docs/store/listing.json"), "utf8")) as Record<
    string,
    unknown
  >;
function png(width: number, height: number, colourType = 2): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8;
  b[25] = colourType;
  return b;
}
function tree(listing: unknown, files: Record<string, Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "listing-"));
  const put = (p: string, c: string | Buffer) => {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  };
  put("docs/store/listing.json", JSON.stringify(listing));
  for (const [p, c] of Object.entries(files)) put(`docs/store/assets/${p}`, c);
  return dir;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const clone = () => JSON.parse(JSON.stringify(realListing())) as Record<string, any>;
const finished = () => {
  const l = clone();
  for (const k of Object.keys(l.urls)) l.urls[k] = "https://chatdukan.example/page";
  l.review_notes = "demo account given";
  return l;
};
const goodAssets = (): Record<string, Buffer> => {
  const f: Record<string, Buffer> = {
    "icon-1024.png": png(1024, 1024),
    "play-icon-512.png": png(512, 512),
    "feature-graphic-1024x500.png": png(1024, 500),
  };
  for (const loc of ["en-US", "ur"])
    for (const n of ["01", "02"]) f[`screenshots/${loc}/${n}.png`] = png(1290, 2796);
  return f;
};

describe("store listing checker (phase 158)", () => {
  it("the real draft is inside every limit and has no blocker in draft mode", async () => {
    const m = await load();
    const r = m.checkListing(root);
    expect(r.blockers).toEqual([]);
    expect(r.warnings.length).toBeGreaterThan(0); // the TODO addresses
    const doc = realListing() as {
      app_name: string;
      locales: Record<string, Record<string, string>>;
    };
    for (const loc of Object.keys(doc.locales))
      for (const [f, max] of Object.entries(m.LIMITS))
        if (doc.locales[loc]?.[f])
          expect(Array.from(doc.locales[loc][f]).length, `${loc}.${f}`).toBeLessThanOrEqual(max);
  });
  it("a finished listing with the right assets passes final mode", async () => {
    const m = await load();
    const dir = tree(finished(), goodAssets());
    expect(m.checkListing(dir, { final: true }).blockers).toEqual([]);
    expect(m.checkAssets(dir, { final: true }).blockers).toEqual([]);
  });
  it("TODO and missing assets are warnings in draft mode and blockers in final mode", async () => {
    const m = await load();
    const dir = tree(clone());
    expect(m.checkListing(dir).blockers).toEqual([]);
    expect(m.checkListing(dir, { final: true }).blockers.length).toBeGreaterThanOrEqual(5);
    expect(m.checkAssets(dir).blockers).toEqual([]);
    expect(m.checkAssets(dir, { final: true }).blockers.length).toBeGreaterThanOrEqual(5);
  });
  it("a text over its limit, an empty text and a missing locale are blockers", async () => {
    const m = await load();
    const long = finished();
    long.locales["en-US"].apple_subtitle = "x".repeat(31);
    expect(m.checkListing(tree(long)).blockers.join("\n")).toContain(
      "en-US.apple_subtitle is 31 characters; the limit is 30",
    );
    const empty = finished();
    empty.locales.ur.play_short_description = "  ";
    expect(m.checkListing(tree(empty)).blockers.join("\n")).toContain(
      "ur.play_short_description is missing or empty",
    );
    const nolocale = finished();
    delete nolocale.locales.ur;
    expect(m.checkListing(tree(nolocale)).blockers.join("\n")).toContain("locale ur is missing");
  });
  it("Urdu letters are counted as characters, not bytes", async () => {
    const m = await load();
    const l = finished();
    l.locales.ur.apple_subtitle = "ا".repeat(30); // 30 characters, 60 bytes
    expect(m.checkListing(tree(l)).blockers.join("\n")).not.toContain("ur.apple_subtitle");
    l.locales.ur.apple_subtitle = "ا".repeat(31);
    expect(m.checkListing(tree(l)).blockers.join("\n")).toContain(
      "ur.apple_subtitle is 31 characters",
    );
  });
  it("keywords with spaces around commas or empty items, and a description that forgets the WhatsApp and Meta sentence, are blockers", async () => {
    const m = await load();
    const k = finished();
    k.locales["en-US"].apple_keywords = "shop, orders";
    expect(m.checkListing(tree(k)).blockers.join("\n")).toContain("en-US.apple_keywords");
    const k2 = finished();
    k2.locales["en-US"].apple_keywords = "shop,,orders";
    expect(m.checkListing(tree(k2)).blockers.join("\n")).toContain("en-US.apple_keywords");
    const n = finished();
    n.locales["en-US"].play_full_description = "A tool for shops.";
    expect(m.checkListing(tree(n)).blockers.join("\n")).toContain(
      "not made by or endorsed by WhatsApp or Meta",
    );
  });
  it("an address that is not https is a blocker", async () => {
    const m = await load();
    const l = finished();
    l.urls.privacy_policy = "http://chatdukan.example/privacy";
    expect(m.checkListing(tree(l)).blockers.join("\n")).toContain(
      "urls.privacy_policy must be an https address",
    );
  });
  it("asset sizes: a wrong size, a transparent App Store icon, a non-PNG, mixed screenshot sizes and too many screenshots are blockers", async () => {
    const m = await load();
    const wrong = goodAssets();
    wrong["play-icon-512.png"] = png(500, 500);
    expect(m.checkAssets(tree(finished(), wrong)).blockers.join("\n")).toContain(
      "play-icon-512.png is 500 by 500; it must be 512 by 512",
    );
    const alpha = goodAssets();
    alpha["icon-1024.png"] = png(1024, 1024, 6);
    expect(m.checkAssets(tree(finished(), alpha)).blockers.join("\n")).toContain("alpha channel");
    const notPng = goodAssets();
    notPng["feature-graphic-1024x500.png"] = Buffer.from(
      "not a png at all, just some text bytes here",
    );
    expect(m.checkAssets(tree(finished(), notPng)).blockers.join("\n")).toContain(
      "feature-graphic-1024x500.png is not a PNG file",
    );
    const mixed = goodAssets();
    mixed["screenshots/ur/02.png"] = png(1080, 1920);
    expect(m.checkAssets(tree(finished(), mixed)).blockers.join("\n")).toContain(
      "have different sizes",
    );
    const many = goodAssets();
    for (let i = 3; i <= 9; i++) many[`screenshots/en-US/0${i}.png`] = png(1290, 2796);
    expect(m.checkAssets(tree(finished(), many)).blockers.join("\n")).toContain("use at most 8");
  });
});
