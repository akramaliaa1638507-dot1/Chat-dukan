import { z } from "zod";

/** 72 is the bcrypt byte limit that Supabase enforces. */
export const credentialsSchema = z.object({
  email: z.string().trim().pipe(z.email()),
  password: z.string().min(8).max(72),
});

export type Credentials = z.infer<typeof credentialsSchema>;

/** Returns which field is wrong, or null when both are fine. Used by the sign-in forms. */
export function checkCredentials(input: {
  email: string;
  password: string;
}): "email" | "password" | null {
  const result = credentialsSchema.safeParse(input);
  if (result.success) return null;
  const first = result.error.issues[0]?.path[0];
  return first === "password" ? "password" : "email";
}
