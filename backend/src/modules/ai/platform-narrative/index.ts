export {
  NARRATIVE_KEY,
  NARRATIVE_OUTPUT,
  NARRATIVE_ROUTE,
  NARRATIVE_TASK,
  composeNarrative,
} from "./schema.js";
export type { NarrativeAnswer } from "./schema.js";
export { checkNarrative, normalizeFigure } from "./consistency.js";
export type { NarrativeVerdict } from "./consistency.js";
export { NarrativeInputTooLarge, narrativeUserText, tablesForModel } from "./input.js";
export { createNarrator } from "./narrate.js";
export type { NarrativeOutcome, Narrator } from "./narrate.js";
export { createReportStore } from "./store.js";
export type { ReportStore } from "./store.js";
export { produceReport } from "./produce.js";
export type { NarrativeStatus, ProducedReport } from "./produce.js";
