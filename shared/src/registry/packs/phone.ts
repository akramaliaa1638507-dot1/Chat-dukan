function stripSeparators(input: string): string {
  const cleaned = input.trim().replace(/[\s\-().]/g, "");
  return cleaned.startsWith("00") ? `+${cleaned.slice(2)}` : cleaned;
}

/** Generic rule: international format only. Returns E.164 or null. */
export function normalizeE164(input: string): string | null {
  const s = stripSeparators(input);
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

/** Pakistan mobile numbers only (WhatsApp is mobile). Accepts 03xx..., 3xx..., 92..., +92..., 0092... */
export function normalizePkMobile(input: string): string | null {
  const s = stripSeparators(input);
  let rest: string;
  if (s.startsWith("+92")) rest = s.slice(3);
  else if (s.startsWith("92") && s.length === 12) rest = s.slice(2);
  else if (s.startsWith("0")) rest = s.slice(1);
  else rest = s;
  return /^3\d{9}$/.test(rest) ? `+92${rest}` : null;
}
