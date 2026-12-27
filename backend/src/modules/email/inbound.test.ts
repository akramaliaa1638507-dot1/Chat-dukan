import { describe, expect, it } from "vitest";
import { createEmailProvider, fromAddress } from "./inbound.js";

const D = "mail.example.com";
const form = (o: Record<string, string>) => Buffer.from(Object.entries(o).map(([k, v]) => `--b\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("") + "--b--\r\n");

describe("inbound email", () => {
  it("is not fooled by an address inside the display name", () => {
    expect(fromAddress('"Boss <victim@bank.com>" <bad@evil.com>')).toBe("bad@evil.com");
    expect(fromAddress("<a@b.com> <c@d.com>")).toBeNull();
  });
  it("reads a mail and marks an unsigned sender", () => {
    const body = form({ envelope: `{"to":["shop1@${D}"]}`, from: "Ali <ali@gmail.com>", text: "salam", dkim: "none", headers: "Message-ID: <1@x>" });
    const out = createEmailProvider(D).parse(body, { "content-type": "multipart/form-data; boundary=b" });
    expect(out.externalAccountId).toBe("shop1");
    expect(out.payload).toMatchObject({ identity: "unverified:ali@gmail.com", text: "salam" });
  });
});
