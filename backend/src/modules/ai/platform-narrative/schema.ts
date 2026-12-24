import { z } from "zod";
import { defineOutputSchema } from "../prompts/output.js";

/**
 * Phase 94 (old name 33D part 5): the answer format of the report narrative (docs/05 section 9.7a). The CODE owns it; a prompt version stores only the
 * key `report_narrative_v1`. The model writes a headline and a few points from the figures it is shown; it does no arithmetic of its own
 * (the check in `consistency.ts` refuses a figure that is not in the tables).
 */
export const NARRATIVE_KEY = "report_narrative_v1";
export const NARRATIVE_TASK = "report_narrative";
export const NARRATIVE_ROUTE = "report_narrative";
export const MAX_POINTS = 8;

export const narrativeSchema = z
  .object({
    headline: z.string().min(1).max(200),
    points: z.array(z.string().min(1).max(400)).min(1).max(MAX_POINTS),
  })
  .strict();
export type NarrativeAnswer = z.infer<typeof narrativeSchema>;

// Strict provider schema: every key required, nothing extra (the plain subset all three providers accept, item 255).
const jsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "points"],
  properties: {
    headline: { type: "string" },
    points: { type: "array", minItems: 1, maxItems: MAX_POINTS, items: { type: "string" } },
  },
} as const;

export const NARRATIVE_OUTPUT = defineOutputSchema<NarrativeAnswer>({
  key: NARRATIVE_KEY,
  schemaName: "report_narrative",
  jsonSchema: jsonSchema as unknown as Record<string, unknown>,
  validator: narrativeSchema,
});

/** The stored text: the headline, a blank line, one dash line per point. Plain text, no markup (the check refuses markup). */
export function composeNarrative(a: NarrativeAnswer): string {
  return `${a.headline.trim()}\n\n${a.points.map((p) => `- ${p.trim()}`).join("\n")}`;
}
