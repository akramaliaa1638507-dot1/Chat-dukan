import { PRODUCT_NAME } from "@chatdukan/shared";
import { utcToday } from "../platform-reports/index.js";
import type { Cell, ReportKind, Section } from "../platform-reports/index.js";
import type { StoredReport } from "./repo.js";

/**
 * Phase 95: the plain text of the emails. Pure, no I/O. The email goes to an outside provider, so it carries class A platform figures only (what a
 * report holds), shop ids cut to their first 8 characters, no link and no markup. Rows are cut at MAX_ROWS_PER_SECTION per section and the whole digest
 * at MAX_DIGEST_CHARS; the full figures stay in `platform_reports` (and, from phase 97, the admin API).
 */
export const MAX_ROWS_PER_SECTION = 25;
export const MAX_DIGEST_CHARS = 60_000;

const KIND_TITLE: Record<ReportKind, string> = {
  ai_cost: "AI cost",
  ai_usage: "AI usage",
  ai_provider: "AI providers",
  platform_health: "Platform health",
};
const BASIS_TEXT: Record<Section["basis"], string> = {
  period_figures: "figures of the period",
  estimate: "estimate, not an invoice",
  entered_by_hand: "entered by hand",
  snapshot_now: "snapshot when the report was made",
};

function cellText(column: string, c: Cell): string {
  if (c === null) return "-";
  const s = String(c).replace(/[\r\n|]+/g, " ");
  return column === "shop_id" ? s.slice(0, 8) : s;
}

function renderSection(s: Section): string {
  const lines = [`${s.title} (${BASIS_TEXT[s.basis]})`];
  if (s.rows.length === 0) {
    lines.push("no rows");
  } else {
    lines.push(s.columns.join(" | "));
    for (const row of s.rows.slice(0, MAX_ROWS_PER_SECTION))
      lines.push(row.map((c, i) => cellText(s.columns[i] ?? "", c)).join(" | "));
    if (s.rows.length > MAX_ROWS_PER_SECTION)
      lines.push(`showing ${MAX_ROWS_PER_SECTION} of ${s.rows.length} rows`);
  }
  if (s.truncated) lines.push("the report itself was cut at its row limit");
  return lines.join("\n");
}

export function renderReport(r: StoredReport): string {
  const period =
    r.period.start === r.period.end ? r.period.start : `${r.period.start} to ${r.period.end}`;
  const out = [`== ${KIND_TITLE[r.kind]}, ${period}`];
  // A narrative reaches the email only when the consistency check accepted it (the column says so).
  out.push(
    r.narrative !== null && r.narrativeChecked
      ? `Summary (written by AI, figures checked by code):\n${r.narrative}`
      : "Summary: none (figures only).",
  );
  if (r.tables.notes.length > 0)
    out.push(["Notes:", ...r.tables.notes.map((n) => `- ${n}`)].join("\n"));
  for (const s of r.tables.sections) out.push(renderSection(s));
  return out.join("\n\n");
}

export interface Digest {
  subject: string;
  text: string;
  /** Reports whose text is in the email: only these are marked delivered. */ included: string[];
  omitted: number;
}

export function renderDigest(reports: readonly StoredReport[], now: Date): Digest {
  const head = `${PRODUCT_NAME} platform reports, ${utcToday(now)}\nAI cost is an estimate, not an invoice. Shop ids are shortened to 8 characters.`;
  const parts: string[] = [head];
  const included: string[] = [];
  let size = head.length;
  for (const r of reports) {
    const text = renderReport(r);
    if (size + text.length + 2 > MAX_DIGEST_CHARS) {
      if (included.length > 0) break;
      // One report alone is too long: send what fits and say so. The full report stays stored.
      parts.push(
        `${text.slice(0, Math.max(0, MAX_DIGEST_CHARS - size - 200))}\n\n(cut for length; the full report is stored)`,
      );
      included.push(r.reportId);
      break;
    }
    parts.push(text);
    included.push(r.reportId);
    size += text.length + 2;
  }
  const omitted = reports.length - included.length;
  if (omitted > 0)
    parts.push(`${omitted} more report${omitted === 1 ? "" : "s"} will follow in the next email.`);
  return {
    subject: `${PRODUCT_NAME} platform reports ${utcToday(now)}`,
    text: parts.join("\n\n"),
    included,
    omitted,
  };
}

/** One problem of a job run. `code` is a short token (never a message), so an alert email cannot carry data. */
export interface JobFailure {
  kind: ReportKind | "job";
  period: string | null;
  code: string;
}

const token = (s: string): string => s.replace(/[^A-Za-z0-9_:.-]/g, "_").slice(0, 80);

export function renderAlert(
  failures: readonly JobFailure[],
  now: Date,
): { subject: string; text: string } {
  const lines = failures.map(
    (f) => `- ${f.kind}${f.period === null ? "" : ` ${f.period}`}: ${token(f.code)}`,
  );
  const text = [
    `The nightly platform report job of ${PRODUCT_NAME} had problems on ${utcToday(now)} (UTC):`,
    ...lines,
    "",
    "A report with no summary still goes out as figures only. Codes only are listed here; the worker log has the rest.",
  ].join("\n");
  return { subject: `${PRODUCT_NAME} ALERT: platform reports ${utcToday(now)}`, text };
}
