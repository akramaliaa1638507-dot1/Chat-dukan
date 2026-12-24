import { describe, expect, it } from "vitest";
import { verifyFinalText } from "./verify-final.js";
import type { AgentMessage } from "./types.js";

// Phase 33A-3c-1: the check of a final answer.
const sys = (text: string): AgentMessage => ({ role: "system", text });
const user = (text: string): AgentMessage => ({ role: "user", text });
const tool = (text: string): AgentMessage => ({ role: "tool", text });
const H: AgentMessage[] = [
  sys("rules"),
  user("how much is sugar? I will pay 500"),
  tool(
    'TOOL RESULT {"name":"Sugar 1kg","price_minor":15000,"stock":"in_stock","payments":["cash on delivery"]}',
  ),
];

describe("verifyFinalText", () => {
  it("accepts a text with no number or with numbers a tool result holds", () => {
    expect(verifyFinalText("The shop will reply shortly.", H)).toBeNull();
    expect(verifyFinalText("Sugar 1kg costs 15000. Cash on delivery is available.", H)).toBeNull();
    expect(verifyFinalText("1. Sugar 1kg", H)).toBeNull();
  });
  it("refuses a number no backend line holds, even one the customer said", () => {
    expect(verifyFinalText("Sugar costs 12000.", H)).toBe("number");
    expect(verifyFinalText("Thank you for your 500.", H)).toBe("number");
  });
  it("Arabic-Indic digits are the same numbers", () => {
    expect(verifyFinalText("قیمت ١٥٠٠٠ ہے", H)).toBeNull();
    expect(verifyFinalText("قیمت ١٢٠٠٠ ہے", H)).toBe("number");
  });
  it("refuses a payment method no backend line names, even one the customer asked for", () => {
    expect(
      verifyFinalText("You can pay by JazzCash.", [...H, user("can I pay by jazzcash?")]),
    ).toBe("payment_claim");
    expect(
      verifyFinalText("You can pay by JazzCash.", [...H, tool("payments: jazzcash")]),
    ).toBeNull();
  });
  it("refuses empty, long, markup, links and control characters", () => {
    expect(verifyFinalText("   ", H)).toBe("empty");
    expect(verifyFinalText("a".repeat(1001), H)).toBe("too_long");
    expect(verifyFinalText("<b>hi</b>", H)).toBe("markup");
    expect(verifyFinalText("see https://x.example", H)).toBe("link");
    expect(verifyFinalText("see shop.com", H)).toBe("link");
    expect(verifyFinalText("hi\u0007there", H)).toBe("control");
  });
  it("a number from an assistant line is not a fact", () => {
    expect(verifyFinalText("Total 777.", [...H, { role: "assistant", text: "total 777" }])).toBe(
      "number",
    );
  });
});
