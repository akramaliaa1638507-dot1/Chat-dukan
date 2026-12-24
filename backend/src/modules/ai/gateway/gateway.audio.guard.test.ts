import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Phase 31A: plain text checks over the audio migration and the audio code. They fail when somebody weakens a rule without saying so. */
const migration = readFileSync(
  new URL("../../../../../supabase/migrations/20261122120000_ai_audio.sql", import.meta.url),
  "utf8",
);
const gateway = readFileSync(new URL("./gateway.ts", import.meta.url), "utf8");
const ports = readFileSync(new URL("./sql-ports.ts", import.meta.url), "utf8");

describe("audio in the AI gateway (phase 31A)", () => {
  it("the new reader is a definer function with an empty search path, granted to the worker only", () => {
    const fn =
      /create function private\.ai_get_audio_route[\s\S]*?\$\$;/.exec(migration)?.[0] ?? "";
    expect(fn).toContain("security definer");
    expect(fn).toContain("set search_path = ''");
    expect(migration).toContain(
      "revoke all on function private.ai_get_audio_route(text) from public;",
    );
    expect(migration).toContain(
      "grant execute on function private.ai_get_audio_route(text) to app_worker;",
    );
    expect(migration).not.toMatch(/grant [^;]*(app_api|anon|authenticated)/);
  });
  it("the price function keeps its definer rules and now returns the audio price", () => {
    const fn =
      /create or replace function private\.ai_get_price[\s\S]*?\$\$;/.exec(migration)?.[0] ?? "";
    expect(fn).toContain("security definer");
    expect(fn).toContain("set search_path = ''");
    expect(fn).toContain("'audio_per_minute_micro'");
  });
  it("the run row gets one number column and still no column for audio, transcript or provider text", () => {
    const added = migration.match(/add column (\w+)/g) ?? [];
    expect(added.sort()).toEqual(["add column audio_per_minute_micro", "add column audio_seconds"]);
    const code = migration.replace(/--.*$/gm, "");
    expect(code).not.toMatch(/\b(transcript|payload|prompt|answer)\b/i);
  });
  it("the transcribe path never writes the text or the audio to the run row", () => {
    const body =
      /async function transcribe[\s\S]*?\n {2}\}\n\n {2}return \{/.exec(gateway)?.[0] ?? "";
    expect(body.length).toBeGreaterThan(500);
    // The FIRST argument of every `finish(` is the run record: codes and numbers only. The text only appears in the returned outcome (second argument).
    const records = [...body.matchAll(/finish\((\{[^}]*\})/g)].map((m) => m[1] ?? "");
    expect(records.length).toBeGreaterThanOrEqual(4);
    for (const rec of records) expect(rec).not.toMatch(/r\.text|input\.audio|\btext\b/);
  });
  it("the price check comes before the provider call, and the size check before the route lookup", () => {
    const body =
      /async function transcribe[\s\S]*?\n {2}\}\n\n {2}return \{/.exec(gateway)?.[0] ?? "";
    expect(body.indexOf("audio_size")).toBeLessThan(body.indexOf("getAudioRoute"));
    expect(body.indexOf("no_audio_price")).toBeLessThan(body.indexOf("callWithFallback"));
    expect(body.indexOf("kill_switch")).toBeLessThan(body.indexOf("callWithFallback"));
    expect(body.indexOf("budget")).toBeLessThan(body.indexOf("callWithFallback"));
  });
  it("the real ports read the audio route only through the definer function and write the audio length", () => {
    expect(ports).toContain("private.ai_get_audio_route($1)");
    expect(ports).toContain("audio_seconds");
    expect(ports).not.toMatch(/from public\.ai_routes|from public\.ai_models/);
  });
});
