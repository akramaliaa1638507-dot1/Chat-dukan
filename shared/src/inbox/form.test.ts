import { describe, expect, it } from "vitest";
import {
  addressDraftToRequest,
  canAssignOthers,
  conversationTitle,
  customerDraftToCreate,
  customerDraftToUpdate,
  customerTitle,
  emptyAddressDraft,
  emptyCustomerDraft,
  replyToRequest,
} from "./form.js";

const KEY = "30000000-0000-4000-8000-000000000001";
const orig = { display_name: "Ayesha", phone_e164: "+923001234567", email: "a@example.com" };

describe("titles", () => {
  it("name, then number, then the fallback", () => {
    expect(conversationTitle({ customer_name: " Ayesha ", customer_phone: "+92300" }, "?")).toBe(
      "Ayesha",
    );
    expect(conversationTitle({ customer_name: null, customer_phone: "+92300" }, "?")).toBe(
      "+92300",
    );
    expect(conversationTitle({ customer_name: "  ", customer_phone: null }, "Unknown")).toBe(
      "Unknown",
    );
  });
  it("an erased customer shows only the fallback", () => {
    expect(
      customerTitle(
        { display_name: null, phone_e164: null, email: null, anonymized: true },
        "Erased",
      ),
    ).toBe("Erased");
  });
});

describe("reply", () => {
  it("trims, refuses empty and over-long, and carries the key", () => {
    expect(replyToRequest("  Salam  ", KEY)).toEqual({
      ok: true,
      value: { text: "Salam", idempotency_key: KEY },
    });
    expect(replyToRequest("   ", KEY)).toEqual({ ok: false, field: "text" });
    expect(replyToRequest("x".repeat(4097), KEY)).toEqual({ ok: false, field: "text" });
    expect(replyToRequest("x".repeat(4096), KEY).ok).toBe(true);
  });
});

describe("new customer", () => {
  it("leaves empty fields out and needs one of name, phone, e-mail", () => {
    expect(customerDraftToCreate({ displayName: " Bilal ", phone: "", email: "" })).toEqual({
      ok: true,
      value: { display_name: "Bilal" },
    });
    expect(
      customerDraftToCreate({ displayName: "", phone: "0300 1234567", email: "B@Example.com" }),
    ).toEqual({ ok: true, value: { phone: "0300 1234567", email: "b@example.com" } });
    expect(customerDraftToCreate(emptyCustomerDraft())).toEqual({
      ok: false,
      field: "display_name",
    });
  });
  it("names the wrong field", () => {
    expect(customerDraftToCreate({ displayName: "x", phone: "12", email: "" })).toEqual({
      ok: false,
      field: "phone",
    });
    expect(customerDraftToCreate({ displayName: "x", phone: "", email: "nope" })).toEqual({
      ok: false,
      field: "email",
    });
    expect(customerDraftToCreate({ displayName: "x".repeat(121), phone: "", email: "" })).toEqual({
      ok: false,
      field: "display_name",
    });
  });
});

describe("customer update", () => {
  const same = { displayName: "Ayesha", phone: "+923001234567", email: "a@example.com" };
  it("sends only what changed, null for a cleared field", () => {
    expect(customerDraftToUpdate(orig, { ...same, displayName: "Ayesha K" })).toEqual({
      ok: true,
      value: { display_name: "Ayesha K" },
    });
    expect(customerDraftToUpdate(orig, { ...same, email: "" })).toEqual({
      ok: true,
      value: { email: null },
    });
  });
  it("refuses a request that changes nothing and one that clears everything", () => {
    expect(customerDraftToUpdate(orig, same)).toEqual({ ok: false, field: "none" });
    expect(customerDraftToUpdate(orig, { displayName: "", phone: "", email: "" })).toEqual({
      ok: false,
      field: "display_name",
    });
  });
  it("clearing one field while another stays is fine", () => {
    expect(
      customerDraftToUpdate(orig, {
        displayName: "",
        phone: "+923001234567",
        email: "a@example.com",
      }),
    ).toEqual({ ok: true, value: { display_name: null } });
  });
});

describe("address", () => {
  const draft = { ...emptyAddressDraft("PK"), city: " Lahore ", line1: "House 1" };
  it("starts in the shop's country and sends only the fields that are filled", () => {
    expect(addressDraftToRequest(draft)).toEqual({
      ok: true,
      value: { country_code: "PK", city: "Lahore", line1: "House 1" },
    });
    expect(
      addressDraftToRequest({ ...draft, label: "Home", postalCode: "54000", isDefault: true }),
    ).toEqual({
      ok: true,
      value: {
        country_code: "PK",
        city: "Lahore",
        line1: "House 1",
        label: "Home",
        postal_code: "54000",
        is_default: true,
      },
    });
  });
  it("names the wrong field", () => {
    expect(addressDraftToRequest({ ...draft, city: " " })).toEqual({ ok: false, field: "city" });
    expect(addressDraftToRequest({ ...draft, line1: "" })).toEqual({ ok: false, field: "line1" });
    expect(addressDraftToRequest({ ...draft, countryCode: "" })).toEqual({
      ok: false,
      field: "country_code",
    });
  });
});

describe("assign", () => {
  it("only conversations.assign gives a conversation to somebody else", () => {
    expect(canAssignOthers(["messages.send"])).toBe(false);
    expect(canAssignOthers(["messages.send", "conversations.assign"])).toBe(true);
  });
});
