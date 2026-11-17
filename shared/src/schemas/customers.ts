import { z } from "zod";
import { isCountryCode } from "../registry/countries.js";

/**
 * Customers and their addresses (docs/02 section 37). A customer is created by the first message of a new person (a channel
 * identity, see conversations.ts) or typed in by a member. Personal fields can be blanked after a deletion request: such a
 * customer is `anonymized` and shows no name, number or e-mail. The client never sends a shop id.
 */
export const CUSTOMER_LIMITS = {
  pageSize: 50,
  maxPageSize: 100,
  maxAddresses: 10,
  maxNameLength: 120,
  maxEmailLength: 254,
} as const;

export const CUSTOMER_SOURCES = ["channel", "merchant"] as const;
export type CustomerSource = (typeof CUSTOMER_SOURCES)[number];

const isoDate = z.string();
const name = z.string().trim().min(1).max(CUSTOMER_LIMITS.maxNameLength);
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(CUSTOMER_LIMITS.maxEmailLength)
  .regex(/^[^@\s]+@[^@\s]+$/, "Not an e-mail address");
/** What a person types. The server turns it into E.164 with the country pack of the shop (docs/02 section 37). */
const phoneInput = z.string().trim().min(5).max(30);
const languageCode = z.string().trim().min(2).max(16);

export const customerAddressSchema = z.object({
  id: z.string().uuid(),
  label: z.string().nullable(),
  country_code: z.string(),
  city: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  postal_code: z.string().nullable(),
  is_default: z.boolean(),
  validated_at: isoDate.nullable(),
  created_at: isoDate,
});
export type CustomerAddress = z.infer<typeof customerAddressSchema>;

/** Who the customer is on one channel. The channel's own id is not sent: the handle (profile name) is enough for a screen. */
export const customerIdentitySchema = z.object({
  id: z.string().uuid(),
  channel_key: z.string(),
  handle: z.string().nullable(),
});
export type CustomerIdentity = z.infer<typeof customerIdentitySchema>;

export const customerSummarySchema = z.object({
  id: z.string().uuid(),
  display_name: z.string().nullable(),
  phone_e164: z.string().nullable(),
  email: z.string().nullable(),
  language_code: z.string().nullable(),
  source: z.enum(CUSTOMER_SOURCES),
  anonymized: z.boolean(),
  created_at: isoDate,
  updated_at: isoDate,
});
export type CustomerSummary = z.infer<typeof customerSummarySchema>;

export const customerDetailSchema = customerSummarySchema.extend({
  addresses: z.array(customerAddressSchema),
  identities: z.array(customerIdentitySchema),
  conversation_ids: z.array(z.string().uuid()),
});
export type CustomerDetail = z.infer<typeof customerDetailSchema>;

export const customerPageSchema = z.object({
  customers: z.array(customerSummarySchema),
  total: z.number().int().min(0),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type CustomerPage = z.infer<typeof customerPageSchema>;

export const listCustomersQuerySchema = z
  .object({
    /** Part of a name, an e-mail or a phone number. */
    q: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(CUSTOMER_LIMITS.maxPageSize)
      .default(CUSTOMER_LIMITS.pageSize),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;

/** A customer typed in by a member: at least a name, a number or an e-mail. */
export const createCustomerRequestSchema = z
  .object({
    display_name: name.optional(),
    phone: phoneInput.optional(),
    email: email.optional(),
    language_code: languageCode.optional(),
  })
  .strict()
  .refine((v) => v.display_name !== undefined || v.phone !== undefined || v.email !== undefined, {
    message: "Give a name, a phone number or an e-mail",
  });
export type CreateCustomerRequest = z.infer<typeof createCustomerRequestSchema>;

/** `null` clears a field. At least one field. A customer cannot end up with no name, no number and no e-mail (checked by the service). */
export const updateCustomerRequestSchema = z
  .object({
    display_name: name.nullable().optional(),
    phone: phoneInput.nullable().optional(),
    email: email.nullable().optional(),
    language_code: languageCode.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change" });
export type UpdateCustomerRequest = z.infer<typeof updateCustomerRequestSchema>;

const addressFields = {
  label: z.string().trim().min(1).max(40),
  country_code: z.string().refine(isCountryCode, { message: "Unknown country" }),
  city: z.string().trim().min(1).max(100),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().min(1).max(200),
  postal_code: z.string().trim().min(1).max(20),
};

export const createAddressRequestSchema = z
  .object({
    label: addressFields.label.optional(),
    country_code: addressFields.country_code,
    city: addressFields.city,
    line1: addressFields.line1,
    line2: addressFields.line2.optional(),
    postal_code: addressFields.postal_code.optional(),
    is_default: z.boolean().optional(),
  })
  .strict();
export type CreateAddressRequest = z.infer<typeof createAddressRequestSchema>;

export const updateAddressRequestSchema = z
  .object({
    label: addressFields.label.nullable().optional(),
    country_code: addressFields.country_code.optional(),
    city: addressFields.city.optional(),
    line1: addressFields.line1.optional(),
    line2: addressFields.line2.nullable().optional(),
    postal_code: addressFields.postal_code.nullable().optional(),
    is_default: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change" });
export type UpdateAddressRequest = z.infer<typeof updateAddressRequestSchema>;
