import { normalizeText } from "../understanding/normalize.js";

/**
 * Scoring of two short texts (phase 27-1). PURE and deterministic, integer thousandths, no database. The same fold is applied to both
 * sides, so a rewrite that is not a real spelling (double letters shrunk, plural "s" cut) can never make two different words equal by
 * accident on one side only. Urdu script and Roman Urdu share no letters: they meet only through the shop's aliases.
 */
export function foldForMatch(text: string): string {
  const t = normalizeText(text)
    .text.toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/(\p{L})\1+/gu, "$1")
    .trim();
  return t;
}

/** Words of a folded text. A long Latin word loses one trailing "s" (shirts and shirt are one word). */
export function tokens(folded: string): string[] {
  if (folded === "") return [];
  return folded
    .split(" ")
    .map((w) => (w.length > 3 && w.endsWith("s") && /^[a-z0-9]+$/.test(w) ? w.slice(0, -1) : w));
}

function trigrams(toks: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of toks) {
    const p = `  ${t} `;
    for (let i = 0; i + 3 <= p.length; i += 1) out.add(p.slice(i, i + 3));
  }
  return out;
}

/** Dice coefficient of the trigram sets (the idea of pg_trgm), in thousandths, rounded down. */
export function diceMilli(a: readonly string[], b: readonly string[]): number {
  const A = trigrams(a);
  const B = trigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let both = 0;
  for (const g of A) if (B.has(g)) both += 1;
  return Math.floor((2000 * both) / (A.size + B.size));
}

/** How much of the query words appear as whole words in the candidate: all of them is worth 900, none 0. */
export function coverageMilli(query: readonly string[], candidate: readonly string[]): number {
  if (query.length === 0) return 0;
  const c = new Set(candidate);
  let hit = 0;
  for (const w of new Set(query)) if (c.has(w)) hit += 1;
  return Math.floor((900 * hit) / new Set(query).size);
}

/** 1000 only for the same folded text; otherwise the better of the trigram score and the word coverage (never above 999). */
export function similarityMilli(queryFolded: string, candidateFolded: string): number {
  if (queryFolded === "" || candidateFolded === "") return 0;
  if (queryFolded === candidateFolded) return 1000;
  const q = tokens(queryFolded);
  const c = tokens(candidateFolded);
  if (q.join(" ") === c.join(" ")) return 1000;
  return Math.min(999, Math.max(diceMilli(q, c), coverageMilli(q, c)));
}
