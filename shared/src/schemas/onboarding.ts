import { z } from "zod";
import { onboardingStepSchema } from "../onboarding/spec.js";

/** One step as the server sees it. `explicit` steps are never answered for the merchant. */
export const onboardingStepStateSchema = z.object({
  key: onboardingStepSchema,
  explicit: z.boolean(),
  answered: z.boolean(),
});

/**
 * GET and PUT answer with this. `answers` holds only what was saved; `defaults` is what each step starts with for THIS
 * shop (null = nothing pre-selected). The shape of one answer is owned by `onboardingSchemas` in the shared package.
 */
export const onboardingStateSchema = z.object({
  status: z.enum(["in_progress", "completed"]),
  steps: z.array(onboardingStepStateSchema),
  answers: z.record(z.string(), z.unknown()),
  defaults: z.record(z.string(), z.unknown().nullable()),
  completed_at: z.string().nullable(),
});
export type OnboardingState = z.infer<typeof onboardingStateSchema>;
