import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 107 (brief item 428): the picture that proves a CONFIRMED payment is kept as long as the payment (7 years); every other chat picture still follows
// the media retention and the erasure of a customer. These checks fail when one of the two places that mark media for deletion forgets the exception.
const read = (f: string): string => readFileSync(new URL(f, import.meta.url), "utf8");
const retention = read("./chat-retention.ts");
const handler = read("./media-handler.ts");
const KEPT = "p.status in ('confirmed', 'partially_refunded', 'refunded')";

describe("proof pictures of confirmed payments are kept", () => {
  it("the 90 day media retention skips them", () => {
    const sql = retention.slice(retention.indexOf("export const chatMediaTarget"));
    expect(sql).toContain(
      "not exists (select 1 from public.payments p where p.shop_id = md.shop_id and p.proof_media_id = md.id and " +
        KEPT +
        ")",
    );
    expect(sql).toMatch(/set transcript = null, file_state = 'pending_delete'/);
  });
  it("the erasure of a customer skips them", () => {
    expect(handler).toContain(
      "not exists (select 1 from public.payments p where p.shop_id = public.message_media.shop_id and p.proof_media_id = public.message_media.id and " +
        KEPT +
        ")",
    );
    expect(handler).toMatch(/set transcript = null,\s+file_state = 'pending_delete'/);
  });
  it("the kept statuses are the ones that need a proof level (a payment that is only waiting, failed or cancelled keeps nothing)", () => {
    expect(KEPT).not.toMatch(/pending|awaiting_review|authorized|failed|cancelled/);
  });
});
