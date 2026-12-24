import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string): string => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
const code = (f: string): string =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("pipeline guards (phase 28B-1)", () => {
  it("the pipeline reaches no database, provider, network, environment, clock or randomness itself", () => {
    expect(code("turn.ts")).not.toMatch(
      /db\/pool|\.query\(|inAgentTx|inShopTx|inUserTx|inJobTx|fetch\(|provider\/|process\.env|Math\.random|Date\.now|new Date|console\./,
    );
  });
  it("every AI call goes through extractIntent and generateReply (callPrompt), never gateway.call and never system text", () => {
    const t = code("turn.ts");
    expect(t).toMatch(/extractIntent\(deps\.gateway/);
    expect(t).toMatch(/generateReply\(deps\.gateway/);
    expect(t).not.toMatch(/gateway\.call\(|callPrompt\(|system:/);
  });
  it("the pipeline sends, saves and flags nothing: it has no write, no outbox, no message or conversation code", () => {
    expect(code("turn.ts")).not.toMatch(
      /outbox|insert\s+into|update\s+public|createMessage|recordInbound|conversations\/|customers\//i,
    );
  });
  it("only an order message goes on to matching.resolve and the order summary; the other intents answer a question or hand over", () => {
    const t = code("turn.ts");
    expect(t).toMatch(/intent !== "order"\) return handover/);
    expect(t.indexOf('intent !== "order"')).toBeLessThan(t.indexOf("matching.resolve("));
    expect(t.indexOf("matching.resolve(")).toBeLessThan(t.indexOf("context.check("));
    expect(t.indexOf("context.check(")).toBeLessThan(t.indexOf("buildReplyFacts("));
    expect(t.indexOf("buildReplyFacts(")).toBeLessThan(
      t.indexOf("generateReply(deps.gateway, { ctx, facts"),
    );
  });
  it("phase 28B-3: a question never builds an order summary: the info paths use lookup and the address check, and order_status is a hand-over", () => {
    const t = code("turn.ts");
    expect(t).toMatch(
      /intent === "order_status"\) return handover\(deps, input, intent, language, status, "order_status_unavailable"\)/,
    );
    expect(t.indexOf("order_status_unavailable")).toBeLessThan(t.indexOf("matching.resolve("));
    expect(t).toMatch(/deps\.matching\.lookup\(shopId, items\)/);
    expect(t).toMatch(/buildItemInfoFacts\(found, focus\)/);
    expect(t).toMatch(/buildShopInfoFacts\(topic, checked,/);
    // the question paths sit between the extraction and the order flow, and never call buildReplyFacts (the order summary)
    const after = t.slice(t.indexOf("async function say("));
    expect(after).not.toMatch(/buildReplyFacts\(|matching\.resolve\(/);
  });
  it("the run function never throws: the exported function wraps it in try and catch", () => {
    const t = code("turn.ts");
    expect(t).toMatch(/try \{\s*return await run\(deps, input\);\s*\} catch/);
  });
  it("only the worker and the server import the pipeline (the handler runs in the worker, the hook in both)", () => {
    const root = new URL("../../../", import.meta.url);
    const importers: string[] = [];
    const stack: URL[] = [root];
    while (stack.length > 0) {
      const d = stack.pop() as URL;
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const u = new URL(e.name + (e.isDirectory() ? "/" : ""), d);
        if (e.isDirectory()) {
          if (!u.pathname.includes("/modules/ai/pipeline/")) stack.push(u);
          continue;
        }
        if (!e.name.endsWith(".ts") || e.name.endsWith(".test.ts")) continue;
        if (
          /ai\/pipeline\//.test(
            readFileSync(u, "utf8")
              .replace(/\/\*[\s\S]*?\*\//g, "")
              .replace(/^\s*\/\/.*$/gm, ""),
          )
        )
          importers.push(u.pathname.slice(root.pathname.length));
      }
    }
    expect(importers.sort()).toEqual(["server.ts", "worker.ts"]);
  });
  it("phase 28B-2: the inbound service tells the hook whether the AI may answer, and the hook writes the event only then", () => {
    const inbound = readFileSync(
      new URL("../../conversations/inbound.ts", import.meta.url),
      "utf8",
    );
    expect(inbound).toMatch(/aiAllowed = !throttled && conv\?\.ai_mode === "on"/);
    expect(inbound.indexOf("const aiAllowed")).toBeLessThan(inbound.indexOf("await afterStore("));
    expect(code("hook.ts")).toMatch(/if \(!e\.aiAllowed\) return;/);
  });
  it("phase 28B-2: the handler is registered as an AI job in the worker and the event carries ids only", () => {
    const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");
    expect(worker).toMatch(/eventType: CUSTOMER_TURN_EVENT, ai: true/);
    expect(worker).toMatch(
      /afterStore: composeAfterStore\(notifyOnStoredMessage\(outbox\), aiTurnOnStoredMessage\(outbox\)\)/,
    );
    expect(code("hook.ts")).toMatch(/payload: \{ messageId, conversationId \}/);
  });
  it("phase 28B-2: the handler calls no model and no database outside a transaction of the job, and never edits a stored text", () => {
    const t = code("handler.ts");
    expect(t).toMatch(/runReplyTurn\(deps\.turn/);
    expect(t).not.toMatch(
      /callPrompt|gateway\.call|fetch\(|insert\s+into|update\s+public|delete\s+from/i,
    );
    expect(t.match(/ctx\.inTx\(/g)?.length).toBe(2);
    // the pipeline runs between the two transactions, not inside one
    const first = t.indexOf("ctx.inTx(");
    const run = t.indexOf("runReplyTurn(");
    const second = t.indexOf("ctx.inTx(", first + 1);
    expect(first).toBeLessThan(run);
    expect(run).toBeLessThan(second);
  });
  it("phase 28B-2: a stored AI reply is sender ai, queued, keyed by the inbound message, and a fixed text hands the conversation over", () => {
    const t = code("handler.ts");
    expect(t).toMatch(/senderType: "ai"/);
    expect(t).toMatch(/deliveryStatus: "queued"/);
    expect(t).toMatch(/clientKey: key/);
    expect(t).toMatch(
      /if \(result\.reply\.needsMerchant\) \{\s*await deps\.conversations\.update\(q, shopId, conversationId, \{ aiMode: "human" \}\);/,
    );
  });
  it("phase 28B-3b: the hand-over notification is written right after the human mode, in the same block and transaction, with ids only", () => {
    const t = code("handler.ts");
    expect(t).toMatch(
      /aiMode: "human" \}\);\s*await writeHandoverNotification\(q, \{ repo: deps\.notifications, outbox: ctx\.outbox \}, \{ shopId, conversationId, messageId \}\);/,
    );
    expect(t.indexOf("writeHandoverNotification(q")).toBeGreaterThan(
      t.indexOf("deps.conversations.insertMessage("),
    );
    expect(code("../../notifications/handler.ts")).not.toMatch(/\btext\b/i);
  });
});
