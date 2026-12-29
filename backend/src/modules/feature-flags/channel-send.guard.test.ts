import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 260: text checks that every channel that sends still asks its switch.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("channel switches are wired", () => {
  it("in the send handlers and the connect routes", () => {
    for (const p of ["../whatsapp/send.ts", "../telegram/send.ts", "../meta-chat/send.ts"]) expect(read(p)).toContain('return fail("channel_off")');
    for (const p of ["../../routes/whatsapp-connection.ts", "../../routes/telegram-connection.ts", "../../routes/meta-chat.ts"]) expect(read(p)).toContain("gate.isOn(");
  });
  it("in the worker: each send handler gets the switch, and no other handler", () => {
    const worker = read("../../worker.ts");
    for (const name of ["createWhatsAppSendHandler", "createTelegramSendHandler", "createMetaSendHandler"]) expect(worker).toMatch(new RegExp(`${name}\\(\\{[^\\n]*gate: channelGate`));
    expect(worker.split("gate: channelGate").length - 1).toEqual(3);
  });
  it("in the worker: each sync job and the store routes", () => {
    const worker = read("../../worker.ts");
    for (const name of ["createShopifyImportHandler", "createShopifyExportHandler"]) expect(worker).toContain(`gatedHandler(channelGate, "shopify", ${name}(`);
    for (const name of ["createWooCommerceImportHandler", "createWooCommerceProductHandler", "createWooCommerceRegisterHandler", "createWooCommerceExportHandler"]) expect(worker).toContain(`gatedHandler(channelGate, "woocommerce", ${name}(`);
    expect(worker).toContain('gatedHandler(channelGate, "google_sheets", createSheetsSyncHandler(');
    for (const p of ["shopify-connection", "woocommerce-connection", "google-sheets-connection"]) expect(read(`../../routes/${p}.ts`)).toContain("gate.isOn(");
  });
});
