import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Plain text checks over the provider layer (phase 24A). They fail when somebody weakens the rules without saying so. */
const dir = new URL("./", import.meta.url);
const src = new URL("../../../", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const text = (f: string) => readFileSync(new URL(f, dir), "utf8");

function walk(d: URL, out: string[] = []): string[] {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const u = new URL(e.name + (e.isDirectory() ? "/" : ""), d);
    if (e.isDirectory()) walk(u, out);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(u.pathname);
  }
  return out;
}

describe("AI provider layer (phase 24A)", () => {
  it("uses no provider SDK and no database: raw fetch only", () => {
    for (const f of files) {
      const t = text(f);
      expect(t, f).not.toMatch(
        /from "(openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|ai|@ai-sdk\/[a-z-]+)"/,
      );
      expect(t, f).not.toMatch(/db\/pool|\bQueryable\b|\.query\(|process\.env/);
    }
  });

  it("never logs, and never puts a key, a prompt or a provider's words in an error", () => {
    for (const f of files) {
      const t = text(f);
      expect(t, f).not.toMatch(/console\.|logger|pino/);
      expect(t, f).not.toMatch(/\.text\(\)|res\.body|response\.body/);
    }
    // The error class takes only a kind, a reason, a provider and numbers.
    expect(text("types.ts")).toMatch(/super\(`ai \$\{provider\} \$\{kind\} \$\{reason\}/);
  });

  it("the key goes only in a header: never in a URL or a body", () => {
    expect(text("gemini.ts")).not.toMatch(/\?key=|key=\$\{/);
    for (const f of ["openai.ts", "anthropic.ts", "gemini.ts"])
      expect(text(f), f).not.toMatch(/apiKey[^,}\n]*(body|JSON\.stringify)/);
  });

  it("every outside call goes through the one error classifier", () => {
    for (const f of ["openai.ts", "anthropic.ts", "gemini.ts"]) {
      const t = text(f);
      expect(t, f).not.toMatch(/\bfetch\(|doFetch\(/);
      expect(t, f).toMatch(/postJson\(|send\(/);
    }
    expect(text("http.ts")).toContain('redirect: "error"');
    expect(text("http.ts")).toContain("AbortSignal.timeout(");
  });

  it("only the provider folder, and later the gateway, may import an adapter (checked: nothing outside imports one yet)", () => {
    const self = new URL("./", import.meta.url).pathname;
    const outside = walk(new URL("modules/", src)).filter((p) => !p.startsWith(self));
    for (const p of outside) {
      const t = readFileSync(p, "utf8");
      expect(t, p).not.toMatch(/ai\/provider\/(openai|anthropic|gemini)\.js/);
    }
  });

  it("the keys are read in the config only, optional, and listed in .env.example", () => {
    const config = readFileSync(new URL("config.ts", src), "utf8");
    const env = readFileSync(new URL("../.env.example", src), "utf8");
    for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"]) {
      expect(config).toMatch(
        new RegExp(`${k}: emptyToUndefined\\(z\\.string\\(\\)\\.min\\(20\\)\\.optional\\(\\)\\)`),
      );
      expect(env).toContain(`${k}=`);
    }
  });
});
