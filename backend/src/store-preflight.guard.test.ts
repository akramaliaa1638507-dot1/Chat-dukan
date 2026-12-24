import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 157: tests the store preflight (scripts/store/preflight.mjs) on made-up folders, so each check is proven to fire and to pass. It does NOT require the real repository to be ready:
// the real app has blockers today, and the script says so when it is run by hand before a store submission.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
type Result = {
  blockers: { id: string; text: string }[];
  warnings: { id: string; text: string }[];
};
const load = async () =>
  (
    (await import(pathToFileURL(resolve(root, "scripts/store/preflight.mjs")).href)) as {
      preflight: (r: string) => Result;
    }
  ).preflight;

function fixture(
  over: {
    app?: Record<string, unknown>;
    deps?: Record<string, string>;
    doc?: string;
    withDeletion?: boolean;
    eas?: unknown;
  } = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), "preflight-"));
  const put = (p: string, content: string) => {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), content);
  };
  const app = {
    name: "ChatDukan",
    version: "1.0.0",
    icon: "./assets/icon.png",
    ios: {
      bundleIdentifier: "pk.chatdukan.app",
      infoPlist: { ITSAppUsesNonExemptEncryption: false },
    },
    android: {
      package: "pk.chatdukan.app",
      adaptiveIcon: { foregroundImage: "./assets/adaptive.png" },
    },
    ...over.app,
  };
  put("mobile/app.json", JSON.stringify({ expo: app }));
  put("mobile/assets/icon.png", "x");
  put("mobile/assets/adaptive.png", "x");
  put(
    "mobile/eas.json",
    JSON.stringify(
      over.eas ?? {
        cli: { appVersionSource: "remote" },
        build: { production: { autoIncrement: true } },
      },
    ),
  );
  put(
    "mobile/package.json",
    JSON.stringify({ dependencies: over.deps ?? { "expo-router": "~6.0.0" } }),
  );
  put("docs/12-store-publishing.md", over.doc ?? "# doc");
  put(
    "backend/src/app.ts",
    over.withDeletion === false ? "// nothing" : 'api.use("/me/delete", accountDeletionRouter())',
  );
  put(
    "mobile/src/components/account-panel.tsx",
    over.withDeletion === false ? "export {}" : "const deleteAccount = () => {};",
  );
  return dir;
}
const ids = (r: Result) => r.blockers.map((b) => b.id);

describe("store preflight (phase 157)", () => {
  it("a ready app has no blocker and no warning", async () => {
    const r = (await load())(fixture());
    expect(r.blockers).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
  it("the placeholder bundle id, a bad id and a missing id are blockers", async () => {
    const pre = await load();
    expect(
      ids(pre(fixture({ app: { ios: { bundleIdentifier: "com.example.chatdukan" } } }))),
    ).toContain("S1");
    expect(
      ids(
        pre(
          fixture({
            app: {
              android: {
                package: "Not Valid",
                adaptiveIcon: { foregroundImage: "./assets/adaptive.png" },
              },
            },
          }),
        ),
      ),
    ).toContain("S1");
    expect(ids(pre(fixture({ app: { ios: {} } })))).toContain("S1");
  });
  it("a missing or absent icon file is a blocker (iOS icon and Android adaptive icon)", async () => {
    const pre = await load();
    expect(ids(pre(fixture({ app: { icon: undefined } })))).toContain("S2");
    expect(ids(pre(fixture({ app: { icon: "./assets/nope.png" } })))).toContain("S2");
    expect(ids(pre(fixture({ app: { android: { package: "pk.chatdukan.app" } } })))).toContain(
      "S3",
    );
  });
  it("no account deletion in the API, or in the phone app, is a blocker", async () => {
    const pre = await load();
    expect(ids(pre(fixture({ withDeletion: false })))).toContain("S6");
    const half = fixture();
    writeFileSync(join(half, "mobile/src/components/account-panel.tsx"), "export {}");
    expect(ids(pre(half))).toContain("S6");
  });
  it("a name over 30 characters and a bad version are blockers; a 0.x version is a warning", async () => {
    const pre = await load();
    expect(ids(pre(fixture({ app: { name: "x".repeat(31) } })))).toContain("S9");
    expect(ids(pre(fixture({ app: { version: "one" } })))).toContain("S10");
    expect(pre(fixture({ app: { version: "0.9.0" } })).warnings.map((w) => w.id)).toContain("S10");
  });
  it("a permission module that the document does not name is a blocker; naming it clears it", async () => {
    const pre = await load();
    const deps = { "expo-camera": "~17.0.0" };
    expect(ids(pre(fixture({ deps })))).toContain("S11");
    expect(ids(pre(fixture({ deps, doc: "section 6 names `expo-camera`" })))).not.toContain("S11");
  });
  it("the EAS settings and the export statement give warnings", async () => {
    const pre = await load();
    const w = pre(
      fixture({
        eas: { cli: {}, build: { production: {} } },
        app: { ios: { bundleIdentifier: "pk.chatdukan.app" } },
      }),
    ).warnings.map((x) => x.id);
    expect(w.filter((x) => x === "S8")).toHaveLength(2);
    expect(w).toContain("S12");
  });
  it("the real app only ever reports blocker kinds that the script knows", async () => {
    const r = (await load())(root);
    expect(
      r.blockers.every((b) => ["S1", "S2", "S3", "S6", "S8", "S9", "S10", "S11"].includes(b.id)),
    ).toBe(true);
  });
});
