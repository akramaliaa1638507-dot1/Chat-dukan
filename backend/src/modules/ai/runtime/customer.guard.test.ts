import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33A-3c-1: plain text checks over the pieces that start, prepare, check and finish a customer chat run.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));
const start = read("./start-run.ts");
const finish = read("./customer-finish.ts");
const prepare = read("./customer-prepare.ts");
const verify = read("./verify-final.ts");
const pg = read("./pg.ts");
const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");

describe("starting a run (phase 33A-3c-1)", () => {
  it("only inserts and selects on the run table, and only startAgentRun creates runs", () => {
    const tables = [...start.matchAll(/(?:from|into|update|join) public\.([a-z_]+)/g)].map(
      (m) => m[1],
    );
    expect([...new Set(tables)]).toEqual(["ai_agent_runs"]);
    expect(start).not.toMatch(/\bdelete\b|\bupdate public/i);
    expect(start).toContain("on conflict do nothing");
  });
  it("nothing that runs inside a run can reach it: the loop, the model port, the handler, the executor and the tools", () => {
    for (const f of [
      "./loop.ts",
      "./gateway-model.ts",
      "./handler.ts",
      "./customer-finish.ts",
      "./customer-prepare.ts",
      "../tools/executor.ts",
      "../tools/registry.ts",
      "../tools/store.ts",
    ]) {
      expect(read(f)).not.toMatch(
        /start-run|startAgentRun|enqueueAgentRun|insert into public\.ai_agent_runs/,
      );
    }
  });
  it("is not called from the worker yet: nothing creates an agent.run event", () => {
    expect(worker).not.toMatch(/startAgentRun/);
  });
});

describe("the customer chat finisher and prepare (phase 33A-3c-1)", () => {
  it("the finisher writes only a message, a notification and the channel send event, under the shared reply key", () => {
    expect(finish).toContain("replyClientKey(messageId)");
    expect(finish).toContain("WHATSAPP_SEND_EVENT");
    expect([...finish.matchAll(/eventType: ([A-Z_]+)/g)].map((m) => m[1])).toEqual([
      "WHATSAPP_SEND_EVENT",
      "TELEGRAM_SEND_EVENT",
    ]);
    expect(finish).not.toMatch(/\.query\(|fetch\(|process\.env/);
  });
  it("a fixed text and a hand-over follow every end that is not a checked answer", () => {
    expect(finish).toMatch(/result\.status === "succeeded" && result\.final !== null/);
    expect(finish).toContain('aiMode: "human"');
    expect(finish).toContain("writeHandoverNotification(");
  });
  it("prepare only reads, only text messages of the customer, only while the AI is on, and never gives a human principal", () => {
    expect(prepare).not.toMatch(/insert|update\(|\.query\(|enqueue|permissions/);
    expect(prepare).toContain('conv.ai_mode !== "on"');
    expect(prepare).toContain('m.content_type !== "text"');
    expect(prepare).toContain('kind: "customer"');
  });
});

describe("the check of a final answer (phase 33A-3c-1)", () => {
  it("is pure, and only lines the backend wrote count as facts", () => {
    expect(verify).not.toMatch(/\bfetch\(|process\.env|node:fs|\.query\(|Date\.now|gateway/);
    expect(verify).toContain('m.role === "system" || m.role === "tool"');
  });
  it("runs in the handler before the run is closed and before onFinished", () => {
    const handler = read("./handler.ts");
    expect(handler.indexOf("deps.verifyFinal(result.final, seen)")).toBeGreaterThan(0);
    expect(handler.indexOf("deps.verifyFinal(result.final, seen)")).toBeLessThan(
      handler.indexOf("await close(result)"),
    );
    expect(handler).toContain('"unsafe_final"');
    expect(pg).toContain("verifyFinal: verifyFinalText");
  });
  it("the worker gives the handler the customer chat parts and still no prompt or model of its own", () => {
    const reg = worker.split("\n").find((l) => l.includes("pgAgentRunHandler(")) ?? "";
    expect(reg).toContain(
      "customerChat: { reads: pgTurnReads, conversations: pgConversationsRepo, notifications: pgNotificationsRepo }",
    );
    expect(reg).not.toMatch(/\bmodel:|\bprepare:|\bonFinished:/);
  });
});

describe("earlier messages and the hand-off rules (phase 33A-3c-2)", () => {
  it("prepare reads the earlier messages only through listMessages, and the only system line it writes is the rules", () => {
    expect(prepare).toContain("listMessages(");
    expect(prepare).toContain("earlierLines(");
    expect([...prepare.matchAll(/role: "system"/g)]).toHaveLength(1);
    expect(prepare).toContain('"bad_cursor"');
  });
  it("an earlier line is a user or assistant line, never a system or tool line", () => {
    const body = prepare.slice(
      prepare.indexOf("export function earlierLines"),
      prepare.indexOf("const UUID"),
    );
    expect(body).not.toMatch(/role: "(system|tool)"/);
    expect(body).toContain('role: "user"');
    expect(body).toContain('role: "assistant"');
  });
});
