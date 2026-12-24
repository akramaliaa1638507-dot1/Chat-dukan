import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 109: text checks over the payment wiring. They fail when a payment screenshot starts confirming, when the cancel of an order touches money that was
// already paid, or when the wiring in the image job or the worker is dropped.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (f: string): string => strip(readFileSync(new URL(f, import.meta.url), "utf8"));
const events = read("./events.ts");
const service = read("./service.ts");
const job = read("../ai/images/job.ts");
const worker = read("../../worker.ts");
const cancelPart = service.slice(
  service.indexOf("cancelForOrder: (shopId"),
  service.indexOf("confirmCodForDelivery: ("),
);
const picturePart = service.slice(service.indexOf("recordProofForPicture: async"));

describe("payment wiring guards", () => {
  it("the event handlers carry ids only and call only the payment service: no SQL, no pool, no transaction of their own", () => {
    expect(events).not.toMatch(/\.query\(|inTx|inShopTx|inJobTx|db\/pool|\/repo\.js/);
    expect(events).toContain(
      'service.cancelForOrder(ctx.shopId, orderId, "order_cancelled", ctx.event.id)',
    );
    expect(events).toContain(
      "service.recordProofForPicture(ctx.shopId, { conversationId, mediaId }, ctx.event.id)",
    );
    expect(events).toContain("payload: { messageId, conversationId, mediaId }");
  });
  it("cancelling an order never touches confirmed money: it is only written to the audit log for a refund", () => {
    expect(cancelPart).toContain('p.status === "confirmed" || p.status === "partially_refunded"');
    expect(cancelPart).toContain("payment.paid_order_cancelled");
    expect(cancelPart.indexOf("payment.paid_order_cancelled")).toBeLessThan(
      cancelPart.indexOf("repo.transition("),
    );
    expect(cancelPart).toContain('actor: "system"');
    expect(cancelPart).not.toMatch(
      /to: "confirmed"|to: "failed"|to: "refunded"|to: "partially_refunded"/,
    );
  });
  it("a picture only becomes a proof (it goes through recordProofFromMedia, which never confirms), and only when exactly one payment waits", () => {
    expect(picturePart).toContain("base.recordProofFromMedia(");
    expect(picturePart).toContain("waiting.length > 1");
    expect(picturePart).toContain("waiting.length === 0");
    expect(picturePart).not.toMatch(/to: "confirmed"|confirm/);
  });
  it("the picture job hands over a payment screenshot only, after the analysis is saved, and the worker passes the builder and registers both handlers", () => {
    expect(job).toContain('result.kind === "payment_screenshot" && deps.paymentProof');
    expect(job.indexOf("saveAnalysis(q, shopId, plan.mediaId, result)")).toBeLessThan(
      job.indexOf("deps.paymentProof(shopId"),
    );
    expect(worker).toContain("paymentProof: paymentProofEvent");
    expect(worker).toContain("...paymentEventHandlers(paymentsService)");
    expect(worker).toContain("...orderEventAckHandlers,");
  });
});
