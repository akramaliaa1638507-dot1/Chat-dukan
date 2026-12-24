import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flat } from "../flat-source.js";

// Text checks (no browser, no device) over the template picker of phase 22E in both inbox screens, and over the route that feeds it.
const web = readFileSync(
  new URL("../../../frontend/app/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const route = readFileSync(
  new URL("../../../backend/src/routes/whatsapp-templates.ts", import.meta.url),
  "utf8",
);

describe("template picker (phase 22E)", () => {
  it("both screens show the picker instead of the text box when the window is closed, and only to people who may reply", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      expect(src, k).toContain("needsTemplate(c.channel_key, c.last_inbound_at)");
      expect(src, k).toMatch(/canReply &&\s*\(needsTemplate/);
      expect(src, k).toContain("<TemplatePicker");
      expect(src, k).toContain("<Composer");
    }
  });

  it("the picker asks for APPROVED templates through the route for staff, not the owner-only list", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      expect(src, k).toContain("useApprovedWhatsAppTemplates(");
      expect(src, k).not.toMatch(/\buseWhatsAppTemplates\(/);
      expect(src, k).not.toMatch(/useSyncWhatsAppTemplates|useCreateWhatsAppTemplate/);
    }
    expect(flat(route)).toContain(
      flat('get("/templates/approved", requireShop(identity, "messages.send")'),
    );
  });

  it("a template is sent with one idempotency key per press, renewed only after success or a new choice", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      const picker = src.slice(src.indexOf("function TemplatePicker"));
      expect(picker, k).toContain("newIdempotencyKey()");
      expect(picker.indexOf("onSuccess"), k).toBeGreaterThan(-1);
      expect(
        picker.indexOf("setKey(newIdempotencyKey())", picker.indexOf("onSuccess")),
        k,
      ).toBeGreaterThan(picker.indexOf("onSuccess"));
    }
  });

  it("a failed message shows its reason through the shared helper, never the raw code", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      expect(src, k).toContain("failedReasonText(m.failed_reason)");
      expect(src, k).not.toMatch(/\{m\.failed_reason\}|\$\{m\.failed_reason\}/);
    }
  });
});
