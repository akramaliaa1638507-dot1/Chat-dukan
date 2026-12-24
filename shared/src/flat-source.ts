/**
 * For guard tests that look for a piece of code in a source file: removes all white space and trailing commas, so a test does not
 * depend on where Prettier breaks a line. Use it on BOTH the source and the wanted text.
 */
export const flat = (s: string): string => s.replace(/\s+/g, "").replace(/,(?=[)\]}])/g, "");
