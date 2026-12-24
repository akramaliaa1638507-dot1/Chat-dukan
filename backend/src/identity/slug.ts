import { randomInt } from "node:crypto";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Lower-case ASCII only, at most 30 characters. Names with no ASCII letters (for example Urdu) become "shop". */
export function slugify(name: string): string {
  const ascii = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") // runs of "-" are already one "-", so no "+" is needed
    .slice(0, 30)
    .replace(/-$/, "");
  return ascii.length >= 3 ? ascii : "shop";
}

function randomSuffix(): string {
  let out = "";
  for (let i = 0; i < 6; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Fits the database rule ^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$ (3 to 48 characters). */
export function makeSlug(name: string, suffix: () => string = randomSuffix): string {
  return `${slugify(name)}-${suffix()}`;
}
