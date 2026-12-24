import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { mediaLinkSchema } from "../schemas/conversations.js";

// Text checks over the file screens of phase 22F-3 (no browser, no device). They fail when somebody weakens the rules.
const web = readFileSync(
  new URL("../../../frontend/app/message-media.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/message-media.tsx", import.meta.url),
  "utf8",
);
const webPanel = readFileSync(
  new URL("../../../frontend/app/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const mobilePanel = readFileSync(
  new URL("../../../mobile/src/components/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
const keysOf = (src: string) =>
  [...src.matchAll(/\bt\(\s*(?:"([^"]+)"|`([^`$]+))/g)].map((m) => m[1] ?? m[2] ?? "");

describe("file screens of phase 22F-3", () => {
  it("both inbox panels show the file control, with the shop from the active shop and the conversation of the thread", () => {
    expect(webPanel).toContain('import { MessageMedia } from "./message-media"');
    expect(webPanel).toContain(
      "<MessageMedia shopId={shopId} conversationId={conversationId} message={m} />",
    );
    expect(webPanel).toContain("shopId={shop.id} conversationId={conversationId}");
    expect(mobilePanel).toContain('import { MessageMedia } from "./message-media"');
    expect(mobilePanel).toContain(
      "<MessageMedia shopId={shopId} conversationId={conversationId} message={m} />",
    );
    expect(mobilePanel).toContain("shopId={shop.id} conversationId={conversationId}");
  });

  it("nothing is loaded until the member presses: the link is asked for on a press only", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      expect(src, k).toContain("useMessageMediaLink(shopId, conversationId)");
      expect(src, k).not.toMatch(/useEffect|useQuery/);
    }
    expect(web).toContain("onClick={() => link.mutate(message.id)}");
    expect(mobile).toContain("link.mutate(message.id,");
  });

  it("the web screen never writes markup, keeps nothing in the browser and opens a document only with noopener", () => {
    expect(web).not.toMatch(
      /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write|eval\(/,
    );
    expect(web).not.toMatch(/localStorage|sessionStorage|document\.cookie|window\.open/);
    expect(web).toContain('rel="noopener noreferrer"');
    expect(web).toContain('referrerPolicy="no-referrer"');
  });

  it("the phone opens only an https link that the server just made, and has no web view", () => {
    expect(mobile).not.toMatch(/WebView|dangerouslySetInnerHTML|innerHTML|eval\(/);
    expect(mobile).not.toMatch(/AsyncStorage|SecureStore|MMKV|localStorage/);
    const opens = [...mobile.matchAll(/Linking\.openURL\(([^)]*)\)/g)].map((m) => m[1]);
    expect(opens).toEqual(["made.url"]);
    expect(mobile).toContain('made.url.startsWith("https://")');
    expect(mobile).toContain('file.url.startsWith("https://")');
  });

  it("every translation key of the two screens exists in English and Urdu", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      const keys = keysOf(src);
      expect(keys.length, k).toBeGreaterThan(3);
      for (const key of keys) {
        const group = key.endsWith(".") ? key.slice(0, -1) : null;
        if (group) {
          expect(typeof get(en, group), `en ${group}`).toBe("object");
          expect(typeof get(ur, group), `ur ${group}`).toBe("object");
        } else {
          expect(typeof get(en, key), `en ${key}`).toBe("string");
          expect(typeof get(ur, key), `ur ${key}`).toBe("string");
        }
      }
    }
    for (const code of ["media_not_found", "media_unavailable"])
      for (const lang of [en, ur]) expect(typeof get(lang, `errors.${code}`), code).toBe("string");
    for (const kind of ["image", "audio", "video", "document", "sticker"])
      for (const lang of [en, ur])
        expect(typeof get(lang, `conversations.media.${kind}`), kind).toBe("string");
  });

  it("the link answer of the server is understood", () => {
    const ok = {
      url: "https://abc.supabase.co/storage/v1/object/sign/customer-media/x?token=T",
      expires_in_seconds: 300,
      kind: "image",
      mime: "image/jpeg",
      size_bytes: 10,
    };
    expect(mediaLinkSchema.safeParse(ok).success).toBe(true);
    expect(mediaLinkSchema.safeParse({ ...ok, url: "not a url" }).success).toBe(false);
    expect(mediaLinkSchema.safeParse({ ...ok, kind: "html" }).success).toBe(false);
  });
});
