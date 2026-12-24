import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOL_CATALOG } from "../ai-setup/api.js";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { REFUND_REASONS } from "../refunds/states.js";
import { RECOMMENDATION_CONFIDENCES, RECOMMENDATION_DISMISS_REASONS } from "./api.js";
import { flat } from "../flat-source.js";

// Phases 126 and 129: text checks over the two screens (refund advice, assistant set-up). They fail when a screen offers a decision without the permission and the version, names a status in a
// request, talks to the network itself, uses a translation key that does not exist (in either language), or is not reachable.
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
const advice = strip(read("../../../frontend/app/refund-advice-panel.tsx"));
const setup = strip(read("../../../frontend/app/assistant-setup-panel.tsx"));
const adviceM = strip(read("../../../mobile/src/components/refund-advice-panel.tsx"));
const setupM = strip(read("../../../mobile/src/components/assistant-setup-panel.tsx"));

describe.each([
  ["web refund advice", advice],
  ["web assistant set-up", setup],
  ["phone refund advice", adviceM],
  ["phone assistant set-up", setupM],
])("screen: %s", (_n, src) => {
  it("talks to the server only through the shared hooks, never to the network or the disk", () => {
    expect(src).not.toMatch(/\bfetch\(|client\.(get|post|put)|axios|localStorage|sessionStorage/);
  });
  it("is RTL safe: no left or right classes", () => {
    expect(src).not.toMatch(
      /\b(ml|mr|pl|pr|left|right)-\d|text-left|text-right|float-(left|right)/,
    );
  });
  it("every translation key it uses exists in English and in Urdu", () => {
    const keys = new Set<string>();
    for (const m of src.matchAll(/\bt\("([a-zA-Z_.]+)"/g)) keys.add(m[1] as string);
    const groups: Record<string, readonly string[]> = {
      "recommendations.filter": ["open", "dismissed", "converted"],
      "recommendations.confidenceLevel": RECOMMENDATION_CONFIDENCES,
      "recommendations.reasons": REFUND_REASONS,
      "recommendations.status": ["open", "dismissed", "converted", "expired"],
      "recommendations.dismissReasons": RECOMMENDATION_DISMISS_REASONS,
      "assistantSetup.statusName": ["active", "paused", "disabled"],
      "assistantSetup.levelName": ["0", "1", "2", "3"],
      "assistantSetup.tool": ASSISTANT_TOOL_CATALOG.map((t) => t.key.replace(".", "_")),
      "assistantSetup.risk": ["read", "draft", "bounded_write", "sensitive"],
    };
    for (const m of src.matchAll(/\bt\(`([a-zA-Z_.]+)\.\$\{/g)) {
      const prefix = m[1] as string;
      expect(
        groups[prefix],
        `a templated key group the guard does not know: ${prefix}`,
      ).toBeDefined();
      for (const k of groups[prefix] ?? []) keys.add(`${prefix}.${k}`);
    }
    expect(keys.size).toBeGreaterThan(10);
    for (const k of keys) {
      expect(typeof get(en, k), `en ${k}`).toBe("string");
      expect(typeof get(ur, k), `ur ${k}`).toBe("string");
    }
  });
});

describe.each([
  ["web", advice],
  ["phone", adviceM],
])("refund advice screen (%s)", (_p, advice) => {
  it("the buttons come from the shared rule (open advice and refunds.approve)", () => {
    expect(advice).toContain("canDecideRecommendation(rec, shop.permissions)");
    expect(advice).not.toMatch(/status === "open"\s*&&\s*shop\.permissions/);
  });
  it("seeing it needs payments.read", () => {
    expect(advice).toContain('activeShop.permissions.includes("payments.read")');
  });
  it("every decision carries the version it was drawn from and names no status, currency, payment or person", () => {
    expect((advice.match(/expected_version: rec\.version/g) ?? []).length).toBe(2);
    const bodies = [...advice.matchAll(/body: \{([^}]*)\}/g)].map((m) => m[1] ?? "");
    expect(bodies.length).toBe(2);
    for (const b of bodies)
      expect(b).not.toMatch(/status|currency|payment_id|decided_by|shop_id|max_refundable/);
  });
  it("the amount is checked before asking and one key is made when the card opens", () => {
    expect(advice).toContain("checkConvertAmount(amountText, rec)");
    expect(advice).toContain("useState(() => newIdempotencyKey())");
    expect(advice).toContain("idempotency_key: key");
  });
});

describe.each([
  ["web", setup],
  ["phone", setupM],
])("assistant set-up screen (%s)", (_p, setup) => {
  it("is for ai.manage only, and sends only a status with a level, or one tool with enabled", () => {
    expect(setup).toContain("canManageAssistant(activeShop.permissions)");
    expect(setup).toContain("save.mutate({ status, autonomy_level: level })");
    expect(setup).toMatch(/tool\.mutate\(\{ toolKey: c\.key, enabled: (e\.target\.checked|v) \}\)/);
    expect(setup).not.toMatch(/agent_id|granted_by|shop_id/);
  });
  it("offers the tools of the shared catalog", () => {
    expect(setup).toContain("ASSISTANT_TOOL_CATALOG.map(");
  });
});

// Phases 132 and 133: the web and the phone set-up screens have level 2 and the refund limit, with the same behaviour.
describe.each([
  ["web", setup],
  ["phone", setupM],
])("assistant set-up screen: level 2 and limits (%s)", (_p, src) => {
  it("offers levels 0, 1, 2 and 3", () => {
    expect(src).toContain("const LEVELS = [0, 1, 2, 3] as const;");
  });
  it("a limit is typed in currency units, made into minor units by the shared helper, and sent only with enabled true; turning off sends no limit", () => {
    expect(src).toContain("parseCashText(text, p.currency)");
    expect(flat(src)).toContain(
      flat(
        'tool.mutate({ toolKey: c.key, enabled: true, limits: { [limitNamesOf(c.key)[0] ?? ""]: value } })',
      ),
    );
    expect(src).toContain("parseCountText(text, limitCeilingOf(p.limitName))");
    expect(flat(src)).toContain(flat("tool.mutate({ toolKey: c.key, enabled: false })"));
    expect(src).not.toMatch(/Number\(text|parseInt|parseFloat/);
  });
  it("the limit texts exist in both languages", () => {
    for (const k of [
      "levelName.2",
      "levelName.3",
      "needsLevel3",
      "limitLabel",
      "limitLabelNotes",
      "limitLabelHandoffs",
      "limitLabelUnits",
      "limitLabelFollowups",
      "limitHint",
      "limitHintNotes",
      "limitHintHandoffs",
      "limitHintUnits",
      "limitHintFollowups",
      "limitSave",
      "limitBad",
      "limitNoCurrency",
      "needsLevel2",
      "needsLimit",
      "tool.refund_request_create",
      "tool.conversation_note_add",
      "tool.conversation_request_human",
      "tool.inventory_count_correct",
      "tool.followup_create",
      "tool.catalog_price_change",
      "risk.bounded_write",
      "risk.sensitive",
    ]) {
      expect(typeof get(en, `assistantSetup.${k}`), `en ${k}`).toBe("string");
      expect(typeof get(ur, `assistantSetup.${k}`), `ur ${k}`).toBe("string");
    }
    for (const code of ["limit_required", "limit_invalid", "limits_not_allowed"]) {
      expect(typeof get(en, `errors.${code}`), `en ${code}`).toBe("string");
      expect(typeof get(ur, `errors.${code}`), `ur ${code}`).toBe("string");
    }
  });
});

describe("reach", () => {
  it("both screens are reachable: a page, a menu entry and the assistant page", () => {
    expect(
      existsSync(
        new URL("../../../frontend/app/dashboard/refund-advice/page.tsx", import.meta.url),
      ),
    ).toBe(true);
    expect(read("../../../frontend/app/dashboard/refund-advice/page.tsx")).toContain(
      "<RefundAdvicePanel />",
    );
    expect(read("../../../frontend/app/dashboard/assistant/page.tsx")).toContain(
      "<AssistantSetupPanel />",
    );
    expect(read("../navigation/nav.ts")).toContain("path: `${DASHBOARD_ROOT}/refund-advice`");
    const shell = read("../../../mobile/src/components/mobile-shell.tsx");
    expect(flat(shell)).toContain(
      flat('current === "refund_advice") content = <RefundAdvicePanel />'),
    );
    expect(flat(shell)).toContain(flat("<AssistantSetupPanel /><ProposalsPanel />"));
    expect(flat(read("../navigation/nav.ts"))).toMatch(
      /key:"refund_advice",(?:(?!key:").)*platforms:\["web","mobile"\]/,
    );
  });
  it("English and Urdu have the same error codes the screens can meet", () => {
    for (const code of [
      "recommendation_not_found",
      "recommendation_closed",
      "recommendation_not_convertible",
      "refund_mismatch",
      "amount_too_high",
      "payment_not_found",
      "payment_not_paid",
      "payment_locked",
      "exceeds_payment",
      "refund_conflict",
      "refund_not_allowed",
      "assistant_not_set_up",
      "assistant_not_found",
      "tool_not_found",
      "version_conflict",
      "forbidden",
      "validation_error",
    ]) {
      expect(typeof get(en, `errors.${code}`), `en ${code}`).toBe("string");
      expect(typeof get(ur, `errors.${code}`), `ur ${code}`).toBe("string");
    }
    expect(get(en, "recommendations.amountHint")).toContain("{{max}}");
    expect(get(ur, "recommendations.amountHint")).toContain("{{max}}");
  });
});
