import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";

// Text checks over the voice note rows of phase 31C (no browser, no device).
const web = readFileSync(
  new URL("../../../frontend/app/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/conversations-panel.tsx", import.meta.url),
  "utf8",
);

describe("voice note rows of phase 31C", () => {
  it("both panels show the transcript of an audio message as its own block, and a plain note when there is none", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      expect(src, k).toContain('m.media?.kind === "audio"');
      expect(src, k).toContain("m.media.transcript ?");
      expect(src, k).toContain('t("conversations.transcriptNone")');
      expect(src, k).toContain('t("conversations.transcript")');
      expect(src, k).not.toContain("${m.media.transcript}");
    }
  });

  it("the transcript is shown as text only, never as markup", () => {
    expect(web).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(mobile).not.toMatch(/WebView|dangerouslySetInnerHTML/);
  });

  it("the new text exists in English and Urdu", () => {
    expect(typeof en.conversations.transcriptNone).toBe("string");
    expect(typeof ur.conversations.transcriptNone).toBe("string");
    expect(ur.conversations.transcriptNone).not.toBe(en.conversations.transcriptNone);
  });
});
