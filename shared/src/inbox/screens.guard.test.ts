import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";

// Text checks over the web screens of phase 19B (no browser). They fail when somebody weakens the rules of the inbox screens.
const app = new URL("../../../frontend/app/", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, app), "utf8");
const panels = {
  conversations: read("conversations-panel.tsx"),
  customers: read("customers-panel.tsx"),
};
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe("web screens of phase 19B", () => {
  it("both pages exist and are titled with the menu label", () => {
    for (const k of ["conversations", "customers"]) {
      expect(existsSync(new URL(`dashboard/${k}/page.tsx`, app)), k).toBe(true);
      expect(read(`dashboard/${k}/page.tsx`)).toContain(`t("nav.${k}")`);
    }
  });

  it("customer text is shown as plain text only: no raw HTML, no markup parsing, no script injection", () => {
    for (const [k, src] of Object.entries(panels)) {
      expect(src, k).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write|eval\(/,
      );
    }
  });

  it("layout uses logical classes only, so Urdu (right to left) lays out correctly", () => {
    for (const [k, src] of Object.entries(panels)) {
      expect(src, k).not.toMatch(
        /\b(ml|mr|pl|pr|left|right|rounded-l|rounded-r|border-l|border-r|text-left|text-right)-/,
      );
    }
  });

  it("each panel needs conversations.read, and writing controls follow messages.send", () => {
    for (const [k, src] of Object.entries(panels)) {
      expect(src, k).toContain('permissions.includes("conversations.read")');
      expect(src, k).toContain('permissions.includes("messages.send")');
    }
    expect(panels.conversations).toMatch(/\{canReply && \(/);
    expect(panels.customers).toContain("canWrite && ");
  });

  it("a reply carries one idempotency key per press, kept on failure and renewed on success", () => {
    const s = panels.conversations;
    expect(s).toContain("newIdempotencyKey()");
    expect(s.indexOf("setKey(newIdempotencyKey())")).toBeGreaterThan(s.indexOf("onSuccess"));
  });

  it("nothing is stored in the browser and the shop id never comes from the page", () => {
    for (const [k, src] of Object.entries(panels)) {
      expect(src, k).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
      expect(src, k).not.toMatch(/shop_id|searchParams|useParams/);
    }
  });

  it("there is no way to delete a customer or a message from these screens", () => {
    for (const [k, src] of Object.entries(panels))
      expect(src, k).not.toMatch(/deleteCustomer\b|deleteMessage|useDeleteCustomer/);
  });

  it("every translation key used in the panels exists in English and Urdu", () => {
    for (const [k, src] of Object.entries(panels)) {
      const literal = [...src.matchAll(/\bt\(\s*(?:"([^"]+)"|`([^`$]+)`)/g)].map(
        (m) => m[1] ?? m[2] ?? "",
      );
      expect(literal.length, k).toBeGreaterThan(10);
      for (const key of literal) {
        expect(typeof get(en, key), `en ${key}`).toBe("string");
        expect(typeof get(ur, key), `ur ${key}`).toBe("string");
      }
      // Keys built from a value: the part before the value must be a group in both languages.
      for (const m of src.matchAll(/\bt\(\s*`([^`$]+)\$\{/g)) {
        const group = (m[1] ?? "").replace(/\.$/, "");
        expect(typeof get(en, group), `en ${group}`).toBe("object");
        expect(typeof get(ur, group), `ur ${group}`).toBe("object");
      }
    }
  });

  it("the values that fill those groups all have a string", () => {
    for (const s of ["open", "pending_merchant", "closed"])
      expect(typeof get(en, `conversations.status.${s}`)).toBe("string");
    for (const s of ["on", "paused", "human"])
      expect(typeof get(ur, `conversations.aiMode.${s}`)).toBe("string");
    for (const s of ["received", "queued", "sent", "delivered", "read", "failed"])
      expect(typeof get(en, `conversations.delivery.${s}`)).toBe("string");
    for (const s of ["customer", "ai", "merchant", "system"])
      expect(typeof get(ur, `conversations.sender.${s}`)).toBe("string");
    for (const s of ["image", "audio", "video", "document", "sticker"])
      expect(typeof get(en, `conversations.media.${s}`)).toBe("string");
    for (const s of ["channel", "merchant"])
      expect(typeof get(ur, `customers.source.${s}`)).toBe("string");
    for (const s of ["display_name", "phone", "email", "none"])
      expect(typeof get(en, `customers.invalid.${s}`)).toBe("string");
    for (const s of ["city", "line1", "country_code", "label", "line2", "postal_code"])
      expect(typeof get(ur, `customers.addresses.invalid.${s}`)).toBe("string");
  });
});
