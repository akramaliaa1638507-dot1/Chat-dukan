import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { PROPOSAL_STATUSES } from "../schemas/ai-proposals.js";
import { KNOWN_FAILURE_REASONS } from "./rules.js";
import { flat } from "../flat-source.js";

// Text checks over the approval inbox of phase 87 (web) and phase 88 (phone). No browser, no device.
const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
const panel = read("../../../frontend/app/proposals-panel.tsx");
const page = read("../../../frontend/app/dashboard/assistant/page.tsx");
const mobile = read("../../../mobile/src/components/proposals-panel.tsx");
const shell = read("../../../mobile/src/components/mobile-shell.tsx");
const hooks = read("../hooks/use-ai-proposals.ts");
const endpoints = read("../api/ai-proposals-endpoints.ts");
const bag = (r: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], r);

describe("approval inbox (phase 87, web)", () => {
  it("only people with ai.use see it, only ai.approve sees the buttons, everything is shown as text", () => {
    expect(panel).toContain('activeShop.permissions.includes("ai.use")');
    expect(panel).toContain("canDecideProposals(shop.permissions)");
    expect((panel.match(/canDecide &&/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(panel).not.toMatch(
      /dangerouslySetInnerHTML|innerHTML|\bfetch\(|localStorage|sessionStorage/,
    );
  });
  it("uses the shared hooks and rules, and joins the live channel only with ai.use", () => {
    for (const h of [
      "useProposals(shop.id)",
      "useDecideProposal(shop.id)",
      "useProposalsRealtime(shop.id, true)",
      "splitProposals(list.data.items)",
      "inputLines(p.input)",
      "failureReasonKey(p.status_reason)",
    ])
      expect(panel).toContain(h);
    // the panel is only mounted past the ai.use check, so `true` means "this person has ai.use"
    expect(panel.indexOf('activeShop.permissions.includes("ai.use")')).toBeLessThan(
      panel.indexOf("useProposalsRealtime(shop.id, true)"),
    );
  });
  it("approving asks first and then runs; rejecting is one tap; the panel never cancels or decides for anyone", () => {
    expect(panel).toContain("askId");
    expect(panel).toContain('t("aiProposals.approveAsk")');
    expect(panel).toContain('decision: "approve"');
    expect(panel).toContain('decision: "reject"');
    expect(panel).not.toContain('decision: "cancel"');
  });
  it("the assistant page shows the panel first, above the chat", () => {
    expect(page).toContain("<ProposalsPanel />");
    expect(page.indexOf("<ProposalsPanel />")).toBeLessThan(page.indexOf("<AssistantPanel />"));
  });
  it("the endpoints touch only the shop's proposals route, and send no body with a decision", () => {
    expect(endpoints).toContain("/ai/proposals");
    expect(endpoints).not.toMatch(/platform|admin/);
    expect(flat(endpoints)).toContain(
      flat("`${base(shopId)}/${encodeURIComponent(proposalId)}/${decision}`, {},"),
    );
  });
  it("the hooks keep nothing in browser storage, use the proposals channel only, and keep their live status apart from the inbox", () => {
    expect(hooks).not.toMatch(/localStorage|sessionStorage/);
    expect(hooks).toContain("proposalsTopic(shopId)");
    expect(hooks).not.toContain("inboxTopic");
    expect(hooks).toContain("`${liveKey(userId, shopId)}:proposals`");
  });
  it("every text key the panel uses exists in English and Urdu, and every status, reason and error is covered", () => {
    const keys = [...panel.matchAll(/t\("(aiProposals\.[A-Za-z.]+)"/g)].map((m) => m[1] as string);
    expect(keys.length).toBeGreaterThan(10);
    for (const k of keys)
      for (const [lang, r] of [
        ["en", en],
        ["ur", ur],
      ] as const)
        expect(typeof bag(r, k), `${lang} ${k}`).toBe("string");
    for (const s of PROPOSAL_STATUSES)
      for (const r of [en, ur]) expect(typeof bag(r, `aiProposals.status.${s}`), s).toBe("string");
    for (const s of [...KNOWN_FAILURE_REASONS, "other"])
      for (const r of [en, ur]) expect(typeof bag(r, `aiProposals.reasons.${s}`), s).toBe("string");
    for (const e of [
      "proposal_not_found",
      "proposal_expired",
      "proposal_not_waiting",
      "proposal_tool_unavailable",
      "forbidden",
    ])
      for (const r of [en, ur]) expect(typeof bag(r, `errors.${e}`), e).toBe("string");
  });
});

describe("approval inbox (phase 88, phone)", () => {
  it("has the same permission rules, hooks and rules as the web screen", () => {
    expect(mobile).toContain('activeShop.permissions.includes("ai.use")');
    expect(mobile).toContain("canDecideProposals(shop.permissions)");
    for (const h of [
      "useProposals(shop.id)",
      "useDecideProposal(shop.id)",
      "useProposalsRealtime(shop.id, true)",
      "splitProposals(list.data.items)",
      "inputLines(p.input)",
      "failureReasonKey(p.status_reason)",
      "askId",
    ])
      expect(mobile).toContain(h);
    expect(mobile.indexOf('activeShop.permissions.includes("ai.use")')).toBeLessThan(
      mobile.indexOf("useProposalsRealtime(shop.id, true)"),
    );
    expect((mobile.match(/canDecide &&/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it("approving asks first, rejecting is one tap, nothing cancels, and nothing leaves the app or runs web code", () => {
    expect(mobile).toContain('t("aiProposals.approveAsk")');
    expect(mobile).toContain('decision: "approve"');
    expect(mobile).toContain('decision: "reject"');
    expect(mobile).not.toContain('decision: "cancel"');
    expect(mobile).not.toMatch(
      /\bfetch\(|WebView|dangerouslySetInnerHTML|Linking|localStorage|sessionStorage|AsyncStorage/,
    );
  });
  it("uses exactly the texts the web screen uses, so Urdu is complete on both", () => {
    const web = new Set([...panel.matchAll(/t\("(aiProposals\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    const phone = new Set([...mobile.matchAll(/t\("(aiProposals\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    expect(web.size).toBeGreaterThan(10);
    for (const k of web) expect(phone.has(k), k).toBe(true);
    for (const k of phone) expect(web.has(k), k).toBe(true);
    expect(mobile).toContain("aiProposals.status.${");
    expect(mobile).toContain("aiProposals.reasons.${");
  });
  it("the assistant screen of the shell shows the panel first, above the chat", () => {
    expect(shell).toContain("<ProposalsPanel />");
    expect(shell.indexOf("<ProposalsPanel />")).toBeLessThan(shell.indexOf("<AssistantPanel />"));
    expect(shell).toContain('current === "assistant"');
  });
});

// Phase 145: the approval card of a price change shows the product name and the price, as text, on both screens.
describe("approval inbox: price change line (phase 145)", () => {
  it("both screens show the line from the proposal's price_change as plain text, using the shared money helper", () => {
    for (const src of [panel, mobile]) {
      expect(src).toContain("<PriceChangeLine p={p} />");
      expect(src).toContain("const c = p.price_change;");
      expect(src).toContain("minorToText(m, c.currency)");
      expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML|Linking\.openURL/);
    }
    expect(panel).toContain("{c.product_name} · {c.variant_name}");
    expect(mobile).toContain("{c.product_name} · {c.variant_name}");
  });
});
