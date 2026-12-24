import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../../../", import.meta.url);
const repoFile = (rel: string): string => readFileSync(new URL(rel, root), "utf8");
const srcFile = (rel: string): string =>
  readFileSync(new URL(`../../../${rel}`, import.meta.url), "utf8");

const read = (f: string): string => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
const code = (f: string): string =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("image understanding guards (phase 32A)", () => {
  it("the stage goes through callPrompt with kind image only, never supplies system text, and never reaches a provider, the network or the database", () => {
    const t = code("analyze.ts");
    expect(t).toMatch(/gateway\.callPrompt\(/);
    expect(t).toMatch(/kind: "image"/);
    expect(t).not.toMatch(
      /gateway\.call\(|system:|provider\/|db\/pool|\.query\(|fetch\(|process\.env|logger/,
    );
  });
  it("the pure files import no database, network or provider code", () => {
    for (const f of ["schema.ts", "settle.ts"])
      expect(code(f), f).not.toMatch(/db\/pool|fetch\(|provider\/|process\.env|Buffer/);
  });
  it("nothing here can confirm or change a payment or an order", () => {
    for (const f of ["schema.ts", "settle.ts", "analyze.ts"])
      expect(code(f), f).not.toMatch(
        /confirmed|verification|payments?\.(review|confirm)|insert\s+into|update\s+public|delete\s+from/i,
      );
  });
  it("a payment screenshot always needs the shop", () => {
    expect(code("settle.ts")).toMatch(
      /a\.kind !== "product_photo" && a\.kind !== "other" \? true :/,
    );
  });
  it("only the pipeline module may import the pipeline: this module does not", () => {
    for (const f of ["analyze.ts", "schema.ts", "settle.ts", "index.ts"])
      expect(code(f), f).not.toMatch(/ai\/pipeline\/|\.\.\/pipeline\//);
  });

  it("the job is registered as an AI job in the worker, with the retry limit the handler knows, and the WhatsApp handler gets the builder", () => {
    const w = srcFile("worker.ts");
    expect(w).toMatch(
      /eventType: IMAGE_ANALYZE_EVENT, ai: true, retry: \{ maxAttempts: IMAGE_MAX_ATTEMPTS/,
    );
    expect(w).toMatch(/image: imageAnalyzeEvent/);
    expect(w).toMatch(/turnEvent: imageTurnEvent/);
  });

  it("the job reads the file and calls the gateway OUTSIDE any transaction, between a read and a write", () => {
    const t = code("job.ts");
    expect(t.match(/ctx\.inTx\(/g)?.length).toBe(2);
    const first = t.indexOf("ctx.inTx(");
    const download = t.indexOf("storage.download(");
    const call = t.indexOf("analyzeImage(");
    const second = t.indexOf("ctx.inTx(", first + 1);
    expect(first).toBeLessThan(download);
    expect(download).toBeLessThan(call);
    expect(call).toBeLessThan(second);
  });

  it("the job never reaches a provider, never logs, never writes outside the analysis slot, and skips throttled senders and conversations not on AI before any call", () => {
    const t = code("job.ts");
    expect(t).not.toMatch(
      /gateway\.call\b|fetch\(|insert\s+into|update\s+public|delete\s+from|logger|provider\//i,
    );
    expect(t).not.toMatch(/payload: \{[^}]*\b(summary|analysis|text)\b/);
    expect(t).toMatch(/m\.throttled/);
    expect(t).toMatch(/conv\.ai_mode !== "on"/);
    expect(t.indexOf("m.throttled")).toBeLessThan(t.indexOf("analyzeImage("));
    expect(t).not.toMatch(/ai\/pipeline\/|\.\.\/pipeline\//);
  });

  it("the analysis is written once, only while the file is stored, and only to message_media.analysis", () => {
    const r = code("repo.ts");
    expect(r).toMatch(
      /update public\.message_media set analysis = \$3::jsonb where shop_id = \$1 and id = \$2 and analysis is null and file_state = 'stored'/,
    );
    expect(r).toMatch(
      /left join public\.message_media md on md\.shop_id = m\.shop_id and md\.id = m\.media_id/,
    );
    expect(r).not.toMatch(/delete\s+from|insert\s+into/i);
  });

  it("the migration adds one nullable object column, only the worker may write it, and erasure, expiry and the data map know it", () => {
    const m = repoFile("supabase/migrations/20261122130000_image_analysis.sql").replace(
      /^\s*--.*$/gm,
      "",
    );
    expect(m).toMatch(
      /add column analysis jsonb check \(analysis is null or \(jsonb_typeof\(analysis\) = 'object' and pg_column_size\(analysis\) <= 4096\)\)/,
    );
    expect(m).toMatch(/grant update \(analysis\) on public\.message_media to app_worker;/);
    expect(m).not.toMatch(/app_api|anon|authenticated/);
    expect(srcFile("modules/privacy/media-handler.ts")).toMatch(/analysis = null/);
    expect(srcFile("modules/privacy/chat-retention.ts")).toMatch(/analysis = null/);
    expect(srcFile("modules/privacy/data-map.ts")).toMatch(
      /personal: \["storage_path", "transcript", "analysis", "sha256"\]/,
    );
  });

  it("the turn waits for the analysis of a picture and never lets the AI judge a payment screenshot", () => {
    const h = srcFile("modules/ai/pipeline/handler.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(h).toMatch(
      /else if \(m\.analysis === null \|\| m\.analysis === undefined\) return null;/,
    );
    expect(h).toMatch(/seen\?\.kind === "payment_screenshot" \? "image_payment"/);
    expect(h).toMatch(/seen === null \|\| seen\.needs_merchant/);
  });
});
