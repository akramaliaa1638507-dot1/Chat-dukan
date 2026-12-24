import type { Cell, ReportTables } from "../platform-reports/index.js";

/**
 * Phase 94: the consistency check (docs/05 section 9.7 item 5). BEST EFFORT, by design: a narrative is accepted only when every figure in it
 * is a figure of the tables the model was shown. It is pure code and judges the text, never the model.
 * It does NOT prove the sentences are true (a right number can be put in a wrong sentence); it proves the model invented no number, no link,
 * no markup and no shop id. When it says no, the report goes out as tables only.
 */
export type NarrativeVerdict =
  | { ok: true }
  | {
      ok: false;
      reason: "empty" | "too_long" | "markup" | "shop_id" | "figure_not_in_tables";
      figure?: string;
    };

export const MAX_NARRATIVE_CHARS = 4000;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const WORD_WITH_DIGIT = /\b[A-Za-z][A-Za-z0-9_]*\d[A-Za-z0-9_]*\b/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const UUID_WHOLE = new RegExp(`^${UUID.source}$`, "i");
const MARKUP = /<[^>]*>|https?:\/\/|www\.|`|\]\(|\[[^\]]*\]\(/i;

/** One canonical spelling for a figure: no thousands commas, no leading zeros, no trailing zeros after the point. "1,250.50" and "1250.5" are the same figure. */
export function normalizeFigure(token: string): string {
  let t = token.replace(/,/g, "");
  if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
  t = t.replace(/^0+(?=\d)/, "");
  return t;
}

function figuresIn(text: string): string[] {
  return (text.match(NUMBER) ?? []).map(normalizeFigure);
}

function textOfCell(c: Cell): string | null {
  if (c === null) return null;
  return typeof c === "number" ? String(c) : c;
}

/** Everything the model was shown, as two things: the set of allowed figures and the text corpus (words that may carry a digit, like `p95_duration_ms`). */
export function allowedFromTables(t: ReportTables): { figures: Set<string>; corpus: string } {
  const figures = new Set<string>();
  const parts: string[] = [t.kind, t.period.start, t.period.end, t.generated_at, ...t.notes];
  for (const s of t.sections) {
    parts.push(s.key, s.title, ...s.columns);
    for (const row of s.rows) {
      for (const c of row) {
        const x = textOfCell(c);
        if (x === null) continue;
        // A shop id is an identifier, not a figure: its digits must not make random numbers allowed.
        if (typeof c === "string" && UUID_WHOLE.test(c)) continue;
        parts.push(x);
      }
    }
  }
  for (const p of parts) for (const f of figuresIn(p)) figures.add(f);
  return { figures, corpus: parts.join(" ").toLowerCase() };
}

/** Judges the narrative text against the tables the model was shown (the SAME object that was put into the model's input). */
export function checkNarrative(text: string, shown: ReportTables): NarrativeVerdict {
  const body = text.trim();
  if (body.length === 0) return { ok: false, reason: "empty" };
  if (body.length > MAX_NARRATIVE_CHARS) return { ok: false, reason: "too_long" };
  if (MARKUP.test(body)) return { ok: false, reason: "markup" };
  if (UUID.test(body)) return { ok: false, reason: "shop_id" };
  const { figures, corpus } = allowedFromTables(shown);
  // A word such as `p95_duration_ms` may be named as it is written in the tables; its digits are then not a figure. Any other word with a digit is checked.
  const cleaned = body.replace(WORD_WITH_DIGIT, (w) =>
    corpus.includes(w.toLowerCase()) ? " " : w,
  );
  for (const raw of cleaned.match(NUMBER) ?? []) {
    const f = normalizeFigure(raw);
    if (!figures.has(f)) return { ok: false, reason: "figure_not_in_tables", figure: raw };
  }
  return { ok: true };
}
