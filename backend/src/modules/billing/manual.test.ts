import { describe, expect, it } from "vitest";
import { createBillingManualService } from "./manual.js";

const ID = "33333333-3333-4333-8333-333333333333";
const body = { plan_code: "basic", method: "easypaisa", reference: "TX-12345", amount_pkr: 2000 };
const txFailing = (dbCode: string) => {
  const fail = () => Promise.reject(Object.assign(new Error("db"), { code: dbCode }));
  return { inShopTx: fail, inUserTx: fail };
};

describe("manual payment", () => {
  it("refuses a used transaction id with 409", async () => {
    const s = createBillingManualService({ tx: txFailing("23505"), instructions: "test account" });
    await expect(s.submit(ID, ID, body)).rejects.toMatchObject({ status: 409 });
  });
  it("is off without payment instructions", async () => {
    const s = createBillingManualService({ tx: txFailing("never"), instructions: null });
    await expect(s.submit(ID, ID, body)).rejects.toMatchObject({ status: 503 });
  });
  it("wants a plan or a pack, not both", async () => {
    const s = createBillingManualService({ tx: txFailing("never"), instructions: "x" });
    await expect(s.submit(ID, ID, { ...body, pack_code: "sms_100" })).rejects.toMatchObject({ status: 422 });
  });
  it("refuses a bad transaction id before the database", async () => {
    const s = createBillingManualService({ tx: txFailing("never"), instructions: "x" });
    await expect(s.submit(ID, ID, { ...body, reference: "a b" })).rejects.toMatchObject({ status: 422 });
  });
  it("suggests PKR from the USD price, and nothing without a rate", async () => {
    const run = async (micro: string | null) => {
      const q = {
        query: (sql: string) =>
          Promise.resolve({ rows: sql.includes("public.plans") ? [{ plan_code: "starter", name: "Starter" }] : sql.includes("pkr_per_usd") ? [{ micro }] : [] }),
      };
      const tx = { inShopTx: (_u: string, _s: string, f: (x: never) => Promise<unknown>) => f(q as never), inUserTx: () => Promise.reject(new Error("unused")) };
      return (await createBillingManualService({ tx: tx as never, instructions: "x" }).state(ID, ID)).plans[0];
    };
    await expect(run("280500000")).resolves.toMatchObject({ price_usd: 7, price_pkr: 1964 });
    await expect(run(null)).resolves.toMatchObject({ price_usd: 7, price_pkr: null });
  });
});
