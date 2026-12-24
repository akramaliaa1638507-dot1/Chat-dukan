import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Text checks over the source (phase 22F-2). They catch someone removing a rule; the behaviour is tested in the other files of this folder.
const srcDir = new URL("../../", import.meta.url).pathname;
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory()
      ? sourceFiles(p)
      : p.endsWith(".ts") && !p.endsWith(".test.ts")
        ? [p]
        : [];
  });
}

describe("customer files: guards", () => {
  it("the service-role key is read only where the storage is built (config, server, worker)", () => {
    const users = sourceFiles(srcDir)
      .filter((f) => readFileSync(f, "utf8").includes("SUPABASE_SERVICE_ROLE_KEY"))
      .map((f) => f.slice(srcDir.length))
      .sort();
    expect(users).toEqual(["config.ts", "server.ts", "worker.ts"]);
  });

  it("the key and the token never reach a log or an error text", () => {
    for (const f of ["storage.ts", "graph-media.ts", "download.ts", "delete-sweep.ts", "link.ts"]) {
      const code = read(`./${f}`);
      expect(code, f).not.toMatch(/console\./);
      expect(code, f).not.toMatch(/logger\.[a-z]+\([^)]*(token|serviceKey|opts\.serviceKey)/);
    }
    expect(read("./storage.ts")).not.toMatch(/super\(`[^`]*serviceKey/);
  });

  it("no call to an outside service sits inside a transaction", () => {
    for (const f of ["download.ts", "delete-sweep.ts", "link.ts"]) {
      const code = read(`./${f}`);
      for (const m of code.matchAll(
        /inJobTx\([^)]*\(q\) => ([^)]*)\)|inShopTx\([^)]*\(q\) => ([^)]*)\)/g,
      )) {
        expect(m[0], f).not.toMatch(/storage\.|graph\.|fetch\(/);
      }
    }
  });

  it("the Graph client sends the token only to Meta hosts, over https, with no redirects", () => {
    const code = read("./graph-media.ts");
    expect(code).toContain("isMetaFileUrl(url)");
    expect(code).toMatch(/redirect: "error"/);
    expect(code).toContain('u.protocol !== "https:"');
  });

  it("only the listed types are stored, and a document is always a download", () => {
    expect(read("./rules.ts").replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(
      /svg|text\/html|javascript/,
    );
    expect(read("./link.ts")).toContain('row.kind === "document" ? "file" : undefined');
  });

  it("the link route needs conversations.read and the shop checks come first", () => {
    const code = readFileSync(new URL("../../routes/message-media.ts", import.meta.url), "utf8");
    expect(code).toContain(
      'requireShop(identity, "conversations.read"), limits.shop, limits.conversations',
    );
    expect(code).toContain("getShop(req).id");
  });

  it("the bucket has no browser policy and the link lives a few minutes at most", () => {
    expect(read("./rules.ts")).toMatch(/SIGNED_LINK_SECONDS = (\d+)/);
    const secs = Number(/SIGNED_LINK_SECONDS = (\d+)/.exec(read("./rules.ts"))?.[1]);
    expect(secs).toBeLessThanOrEqual(600);
    expect(read("./storage.ts")).toContain("public: false");
  });
});
