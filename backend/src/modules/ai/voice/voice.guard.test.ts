import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Plain text checks over the files of phase 31B (voice notes, the transcription job). They fail when somebody weakens a rule without saying so. */
const src = new URL("../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, src), "utf8");
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("voice notes (phase 31B)", () => {
  it("the job is registered as an AI job in the worker, with the retry limit the handler knows", () => {
    expect(read("worker.ts")).toMatch(
      /eventType: VOICE_TRANSCRIBE_EVENT, ai: true, retry: \{ maxAttempts: VOICE_MAX_ATTEMPTS/,
    );
  });

  it("the WhatsApp handler gets the event builder from the worker and writes only through the outbox", () => {
    expect(read("worker.ts")).toMatch(
      /createWhatsAppHandler\(\{ inbound, statuses: pgSendRepo, voice: voiceTranscribeEvent/,
    );
    const h = code("modules/whatsapp/handler.ts");
    expect(h).toMatch(/ctx\.outbox\.enqueue\(q, event\)/);
    expect(h).not.toMatch(/modules\/ai|\.\.\/ai\//);
    expect(h).not.toMatch(/insert into|update public\./i);
  });

  it("the job reads the file and calls the gateway OUTSIDE any transaction, between a read and a write", () => {
    const t = code("modules/ai/voice/handler.ts");
    expect(t.match(/ctx\.inTx\(/g)?.length).toBe(2);
    const first = t.indexOf("ctx.inTx(");
    const download = t.indexOf("storage.download(");
    const call = t.indexOf("gateway.transcribe(");
    const second = t.indexOf("ctx.inTx(", first + 1);
    expect(first).toBeLessThan(download);
    expect(download).toBeLessThan(call);
    expect(call).toBeLessThan(second);
  });

  it("the job calls only gateway.transcribe on the audio route, never a provider, and never logs or writes the text anywhere but the transcript slot", () => {
    const t = code("modules/ai/voice/handler.ts");
    expect(t).toMatch(/route: VOICE_ROUTE/);
    expect(t).toMatch(/const VOICE_ROUTE = "voice_transcribe"/);
    expect(t).not.toMatch(
      /callPrompt|gateway\.call\b|fetch\(|insert\s+into|update\s+public|delete\s+from|logger/i,
    );
    expect(t).not.toMatch(/payload: \{[^}]*\b(text|transcript)\b/);
  });

  it("the transcript is written once, only to message_media.transcript, and the reads are by shop with a left join on the file row", () => {
    const r = code("modules/ai/voice/repo.ts");
    expect(r).toMatch(
      /update public\.message_media set transcript = \$3 where shop_id = \$1 and id = \$2 and transcript is null and file_state = 'stored'/,
    );
    expect(r).toMatch(
      /left join public\.message_media md on md\.shop_id = m\.shop_id and md\.id = m\.media_id/,
    );
    expect(r).not.toMatch(/delete\s+from|insert\s+into/i);
  });

  it("a throttled sender and a conversation that is not on AI never reach the provider", () => {
    const t = code("modules/ai/voice/handler.ts");
    expect(t).toMatch(/m\.throttled/);
    expect(t).toMatch(/conv\.ai_mode !== "on"/);
    expect(t.indexOf("m.throttled")).toBeLessThan(t.indexOf("gateway.transcribe("));
  });

  it("only the pipeline module may import the pipeline: the voice module takes the follow-up event as a dependency", () => {
    for (const f of ["events.ts", "handler.ts", "repo.ts", "index.ts"])
      expect(code(`modules/ai/voice/${f}`), f).not.toMatch(/ai\/pipeline\/|\.\.\/pipeline\//);
  });

  it("the customer turn never answers the marker text of a voice note", () => {
    const t = code("modules/ai/pipeline/handler.ts");
    expect(t).toMatch(
      /if \(m\.content_type === "audio"\) \{\s*text = \(m\.transcript \?\? ""\)\.trim\(\);/,
    );
    expect(t).toMatch(/else if \(text === ""\) return null;/);
  });

  it("the reader of the bucket is a separate interface and the write-side interface did not grow", () => {
    const s = code("modules/media/storage.ts");
    expect(s).toMatch(
      /export interface MediaReader \{\s*download\(path: string, maxBytes: number\): Promise<Uint8Array>;/,
    );
    const iface = /export interface MediaStorage \{[\s\S]*?\n\}/.exec(s)?.[0] ?? "";
    expect(iface).not.toMatch(/\bdownload\(/);
  });
});
