import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { AI_MODES, CONVERSATION_STATUSES } from "../schemas/conversations.js";
import { flat } from "../flat-source.js";

// Text checks over the mobile screens of phase 19C (no device, no renderer). The mobile package has no test runner yet, so the
// check lives here, next to the web one (`screens.guard.test.ts`). They fail when somebody weakens the rules of the inbox screens.
const dir = new URL("../../../mobile/src/components/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8");
const panels = {
  conversations: read("conversations-panel.tsx"),
  customers: read("customers-panel.tsx"),
};
const shell = read("mobile-shell.tsx");
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe("mobile screens of phase 19C", () => {
  it("both panels and the shared helpers exist", () => {
    for (const f of ["conversations-panel.tsx", "customers-panel.tsx", "ui.tsx"])
      expect(existsSync(new URL(f, dir)), f).toBe(true);
  });

  it("the shell imports both panels and has one case for each place", () => {
    expect(shell).toContain('import { ConversationsPanel } from "./conversations-panel"');
    expect(shell).toContain('import { CustomersPanel } from "./customers-panel"');
    expect(flat(shell)).toMatch(/current==="conversations"\)content=\(?<ConversationsPanel/);
    expect(flat(shell)).toMatch(/current==="customers"\)content=\(?<CustomersPanel/);
  });

  it("the links between the two screens go through the shell, and a tap in the bar clears the link", () => {
    expect(shell).toContain('go("customers", id)');
    expect(shell).toContain('go("conversations", id)');
    const press = shell.slice(shell.indexOf("onPress={() => {"));
    expect(press.indexOf("setLink(null)")).toBeGreaterThan(-1);
    expect(press.indexOf("setLink(null)")).toBeLessThan(press.indexOf("setChosen(item.key)"));
  });

  it("the shell lets a tap on a button reach it while the keyboard is open (the reply field sits above Send)", () => {
    expect(shell).toContain('keyboardShouldPersistTaps="handled"');
  });

  it("customer text is shown as plain Text only: no web view, no raw HTML, no link opened from customer data", () => {
    for (const [k, src] of Object.entries(panels)) {
      expect(src, k).not.toMatch(
        /WebView|dangerouslySetInnerHTML|innerHTML|Linking|openURL|eval\(/,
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

  it("nothing is stored on the phone by these screens and the shop id never comes from outside", () => {
    for (const [k, src] of Object.entries(panels)) {
      expect(src, k).not.toMatch(/AsyncStorage|SecureStore|MMKV|localStorage/);
      expect(src, k).not.toMatch(/shop_id|searchParams|useParams|useLocalSearchParams/);
    }
  });

  it("there is no way to delete a customer or a message from these screens", () => {
    for (const [k, src] of Object.entries(panels))
      expect(src, k).not.toMatch(/deleteCustomer\b|deleteMessage|useDeleteCustomer/);
  });

  it("no virtualized list sits inside the shell's ScrollView (it would warn and break paging)", () => {
    for (const [k, src] of Object.entries(panels))
      expect(src, k).not.toMatch(/FlatList|SectionList|VirtualizedList/);
  });

  it("every translation key used in the panels exists in English and Urdu", () => {
    for (const [k, src] of Object.entries(panels)) {
      const keys = [
        ...src.matchAll(
          /(?<!includes\()"((?:conversations|customers|errors|nav)\.[A-Za-z][A-Za-z0-9_.]*[A-Za-z0-9_])"/g,
        ),
      ].map((m) => m[1] ?? "");
      expect(keys.length, k).toBeGreaterThan(10);
      for (const key of keys) {
        expect(typeof get(en, key), `en ${key}`).toBe("string");
        expect(typeof get(ur, key), `ur ${key}`).toBe("string");
      }
      // Keys built from a value: the part before the value must be a group in both languages.
      for (const m of src.matchAll(/`((?:conversations|customers)\.[A-Za-z0-9_.]*?)\$\{/g)) {
        const group = (m[1] ?? "").replace(/\.$/, "");
        expect(typeof get(en, group), `en ${group}`).toBe("object");
        expect(typeof get(ur, group), `ur ${group}`).toBe("object");
      }
    }
  });

  it("the values that fill those groups all have a string", () => {
    for (const s of CONVERSATION_STATUSES)
      for (const lang of [en, ur])
        expect(typeof get(lang, `conversations.status.${s}`), s).toBe("string");
    for (const s of AI_MODES)
      for (const lang of [en, ur])
        expect(typeof get(lang, `conversations.aiMode.${s}`), s).toBe("string");
    for (const s of ["received", "queued", "sent", "delivered", "read", "failed"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `conversations.delivery.${s}`), s).toBe("string");
    for (const s of ["customer", "ai", "merchant", "system"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `conversations.sender.${s}`), s).toBe("string");
    for (const s of ["image", "audio", "video", "document", "sticker"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `conversations.media.${s}`), s).toBe("string");
    for (const s of ["channel", "merchant"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `customers.source.${s}`), s).toBe("string");
    for (const s of ["display_name", "phone", "email", "none"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `customers.invalid.${s}`), s).toBe("string");
    for (const s of ["city", "line1", "country_code", "label", "line2", "postal_code"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `customers.addresses.invalid.${s}`), s).toBe("string");
  });
});
