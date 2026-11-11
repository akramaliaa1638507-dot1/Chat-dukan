/** Length in UTF-8 bytes. Supabase refuses passwords longer than 72 bytes (bcrypt), and Urdu letters take 2 bytes each. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** For the new-password forms. Returns what is wrong, or null when the pair is fine. */
export function checkNewPassword(password: string, confirm: string): "rule" | "mismatch" | null {
  const bytes = utf8ByteLength(password);
  if (password.length < 8 || bytes > 72) return "rule";
  if (password !== confirm) return "mismatch";
  return null;
}
