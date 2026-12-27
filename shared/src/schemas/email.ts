import { z } from "zod";

/** The same rule as migration 79. */
export const emailAddressRequestSchema = z.object({
  local_part: z.string().regex(/^[a-z0-9][a-z0-9-]{2,62}$/).refine((v) => !/^(postmaster|abuse|admin|support|security|mailer-daemon|no-?reply|billing)$/.test(v), "This name is reserved"),
}).strict();
export const emailAddressStateSchema = z.object({ available: z.boolean(), address: z.string().nullable() });
export type EmailAddressState = z.infer<typeof emailAddressStateSchema>;
