import type { ReportTables, Section } from "../platform-reports/index.js";

/**
 * Phase 94: what the model is shown. The tables are cut to a size a model can read, and the check later judges the narrative against the
 * SAME cut tables (never the full ones), so the model cannot be right about a figure it was never given.
 */
export const MAX_ROWS_PER_SECTION = 60;
export const SMALL_ROWS_PER_SECTION = 20;
export const MAX_MODEL_INPUT_CHARS = 40_000;

export class NarrativeInputTooLarge extends Error {
  constructor() {
    super("report is too large for a narrative");
  }
}

function cut(t: ReportTables, rows: number): ReportTables {
  const sections: Section[] = t.sections.map((s) =>
    s.rows.length > rows ? { ...s, rows: s.rows.slice(0, rows), truncated: true } : s,
  );
  return { ...t, sections };
}

/** The tables as the model will see them: at most 60 rows a section, 20 when that is still too long; refuses when even that is too long. */
export function tablesForModel(t: ReportTables): ReportTables {
  for (const rows of [MAX_ROWS_PER_SECTION, SMALL_ROWS_PER_SECTION]) {
    const c = cut(t, rows);
    if (JSON.stringify(c).length <= MAX_MODEL_INPUT_CHARS) return c;
  }
  throw new NarrativeInputTooLarge();
}

/** One JSON line per part, so a text cell can never start a line or a label of the input. */
export function narrativeUserText(t: ReportTables): string {
  const lines = [
    "Figures of one platform report. Write the narrative from these figures only.",
    JSON.stringify({
      kind: t.kind,
      period: t.period,
      generated_at: t.generated_at,
      notes: t.notes,
    }),
    ...t.sections.map((s) =>
      JSON.stringify({
        section: s.key,
        title: s.title,
        basis: s.basis,
        columns: s.columns,
        rows: s.rows,
        truncated: s.truncated,
      }),
    ),
  ];
  return lines.join("\n");
}
