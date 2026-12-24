import { isCountryCode } from "../registry/countries.js";
import { CONVERSATION_LIMITS } from "../schemas/conversations.js";
import type { ConversationSummary, SendMessageRequest } from "../schemas/conversations.js";
import { CUSTOMER_LIMITS } from "../schemas/customers.js";
import type {
  CreateAddressRequest,
  CreateCustomerRequest,
  CustomerDetail,
  UpdateCustomerRequest,
} from "../schemas/customers.js";

/**
 * Form helpers for the inbox and customer screens, shared by web and mobile (phases 19B and 19C). They only turn what a person
 * typed into a request body, or say which field is wrong. The server checks everything again (the phone number is normalized
 * there with the country of the shop); nothing here is a rule the server relies on.
 */

export type Checked<T> = { ok: true; value: T } | { ok: false; field: string };

/** The name of a conversation in a list: the customer's name, else the number, else a words fallback the caller translates. */
export function conversationTitle(
  c: Pick<ConversationSummary, "customer_name" | "customer_phone">,
  fallback: string,
): string {
  return c.customer_name?.trim() || c.customer_phone || fallback;
}

export function customerTitle(
  c: Pick<CustomerDetail, "display_name" | "phone_e164" | "email" | "anonymized">,
  fallback: string,
): string {
  if (c.anonymized) return fallback;
  return c.display_name?.trim() || c.phone_e164 || c.email || fallback;
}

/** A reply as typed. Empty (after trimming) and over-long texts are refused before any request is sent. */
export function replyToRequest(text: string, idempotencyKey: string): Checked<SendMessageRequest> {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > CONVERSATION_LIMITS.maxTextLength)
    return { ok: false, field: "text" };
  return { ok: true, value: { text: trimmed, idempotency_key: idempotencyKey } };
}

export interface CustomerDraft {
  displayName: string;
  phone: string;
  email: string;
}

export const emptyCustomerDraft = (): CustomerDraft => ({ displayName: "", phone: "", email: "" });

export function draftFromCustomer(
  c: Pick<CustomerDetail, "display_name" | "phone_e164" | "email">,
): CustomerDraft {
  return { displayName: c.display_name ?? "", phone: c.phone_e164 ?? "", email: c.email ?? "" };
}

const EMAIL = /^[^@\s]+@[^@\s]+$/;

function checkFields(d: CustomerDraft): string | null {
  if (d.displayName.trim().length > CUSTOMER_LIMITS.maxNameLength) return "display_name";
  const email = d.email.trim();
  if (email !== "" && (email.length > CUSTOMER_LIMITS.maxEmailLength || !EMAIL.test(email)))
    return "email";
  const phone = d.phone.trim();
  if (phone !== "" && (phone.length < 5 || phone.length > 30)) return "phone";
  return null;
}

/** A new customer: empty fields are left out; at least one of name, phone, e-mail is needed. */
export function customerDraftToCreate(d: CustomerDraft): Checked<CreateCustomerRequest> {
  const bad = checkFields(d);
  if (bad) return { ok: false, field: bad };
  const name = d.displayName.trim();
  const phone = d.phone.trim();
  const email = d.email.trim();
  if (name === "" && phone === "" && email === "") return { ok: false, field: "display_name" };
  return {
    ok: true,
    value: {
      ...(name ? { display_name: name } : {}),
      ...(phone ? { phone } : {}),
      ...(email ? { email: email.toLowerCase() } : {}),
    },
  };
}

/**
 * Only what changed goes into the update; a field the person emptied is sent as `null` (clears it). Nothing changed is refused
 * (`field: "none"`) so the screen does not send an empty request. Clearing all three is refused here and by the server.
 */
export function customerDraftToUpdate(
  original: Pick<CustomerDetail, "display_name" | "phone_e164" | "email">,
  d: CustomerDraft,
): Checked<UpdateCustomerRequest> {
  const bad = checkFields(d);
  if (bad) return { ok: false, field: bad };
  const name = d.displayName.trim();
  const phone = d.phone.trim();
  const email = d.email.trim().toLowerCase();
  const body: UpdateCustomerRequest = {};
  if (name !== (original.display_name ?? "")) body.display_name = name === "" ? null : name;
  // The stored number is already E.164; typing it again unchanged is not a change.
  if (phone !== (original.phone_e164 ?? "")) body.phone = phone === "" ? null : phone;
  if (email !== (original.email ?? "")) body.email = email === "" ? null : email;
  if (Object.keys(body).length === 0) return { ok: false, field: "none" };
  const afterName = body.display_name !== undefined ? body.display_name : original.display_name;
  const afterPhone = body.phone !== undefined ? body.phone : original.phone_e164;
  const afterEmail = body.email !== undefined ? body.email : original.email;
  if (!afterName && !afterPhone && !afterEmail) return { ok: false, field: "display_name" };
  return { ok: true, value: body };
}

export interface AddressDraft {
  label: string;
  countryCode: string;
  city: string;
  line1: string;
  line2: string;
  postalCode: string;
  isDefault: boolean;
}

/** The country starts as the shop's country: most customers live where the shop is. */
export const emptyAddressDraft = (countryCode: string): AddressDraft => ({
  label: "",
  countryCode,
  city: "",
  line1: "",
  line2: "",
  postalCode: "",
  isDefault: false,
});

export function addressDraftToRequest(d: AddressDraft): Checked<CreateAddressRequest> {
  const city = d.city.trim();
  const line1 = d.line1.trim();
  if (city === "" || city.length > 100) return { ok: false, field: "city" };
  if (line1 === "" || line1.length > 200) return { ok: false, field: "line1" };
  const countryCode = d.countryCode;
  if (!isCountryCode(countryCode)) return { ok: false, field: "country_code" };
  const label = d.label.trim();
  const line2 = d.line2.trim();
  const postal = d.postalCode.trim();
  if (label.length > 40) return { ok: false, field: "label" };
  if (line2.length > 200) return { ok: false, field: "line2" };
  if (postal.length > 20) return { ok: false, field: "postal_code" };
  return {
    ok: true,
    value: {
      country_code: countryCode,
      city,
      line1,
      ...(label ? { label } : {}),
      ...(line2 ? { line2 } : {}),
      ...(postal ? { postal_code: postal } : {}),
      ...(d.isDefault ? { is_default: true } : {}),
    },
  };
}

/** Members who may give a conversation to somebody else. Taking one for yourself needs only messages.send. */
export const canAssignOthers = (permissions: readonly string[]): boolean =>
  permissions.includes("conversations.assign");
