import { majorTextToMinor } from "../onboarding/amount.js";

/** Bank and wallet statement matching (phase 281). Pure code. A match is only SUGGESTED here; a person confirms it. */
export interface StatementLine {
  date: string; // YYYY-MM-DD
  amountMinor: number; // money in is positive, money out negative
  reference: string;
}
export interface BookEntry {
  journalId: string;
  date: string;
  amountMinor: number;
}

function isoDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text); // day first
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : [];
  if (!y || !m || !d) return null;
  const out = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const at = new Date(`${out}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(out) ? out : null;
}

function cells(row: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === '"') {
      if (quoted && row[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      out.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

/** CSV rows "date,amount,reference". A first row without a date is taken as the header. Bad rows are reported, never guessed. */
export function parseStatementCsv(text: string, currency: string): { lines: StatementLine[]; badRows: number[] } {
  const lines: StatementLine[] = [];
  const badRows: number[] = [];
  text.split(/\r?\n/).forEach((row, index) => {
    if (!row.trim()) return;
    const [rawDate = "", rawAmount = "", reference = ""] = cells(row.replace(/^\uFEFF/, ""));
    const date = isoDate(rawDate);
    const negative = rawAmount.startsWith("-");
    const minor = majorTextToMinor(rawAmount.replace(/^[-+]/, "").replace(/,/g, ""), currency);
    if (date && minor) lines.push({ date, amountMinor: negative ? -minor : minor, reference: reference.slice(0, 60) });
    else if (!(index === 0 && !date)) badRows.push(index + 1);
  });
  return { lines, badRows };
}

/** A key per line so the same file imported twice adds nothing; two equal lines in one file stay two. */
export function statementKeys(lines: readonly StatementLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `${l.date}|${l.amountMinor}|${l.reference}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}|${n}`;
  });
}

const dayNumber = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000;

/** For each line: the closest unused book entry of the same amount within `days`, or null (missing in the books). */
export function suggestMatches(lines: readonly StatementLine[], books: readonly BookEntry[], days = 3): (string | null)[] {
  const used = new Set<string>();
  return lines.map((line) => {
    let best: BookEntry | null = null;
    let gap = days + 1;
    for (const book of books) {
      const distance = Math.abs(dayNumber(book.date) - dayNumber(line.date));
      if (!used.has(book.journalId) && book.amountMinor === line.amountMinor && distance < gap) {
        best = book;
        gap = distance;
      }
    }
    if (best) used.add(best.journalId);
    return best?.journalId ?? null;
  });
}
