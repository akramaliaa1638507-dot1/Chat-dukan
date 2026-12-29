import { z } from "zod";

/**
 * Phase 257: a crash on the web or in the phone app, as it leaves the device.
 * PRIVACY: there is no message field. Only the error class, code places and a screen name with ids removed.
 */
const frameSchema = z.object({
  function: z.string().regex(/^[A-Za-z0-9_$.<>? [\]]{1,100}$/),
  filename: z.string().regex(/^[A-Za-z0-9_.~()[\]-]{1,120}$/),
  lineno: z.number().int().min(0).max(10_000_000),
  colno: z.number().int().min(0).max(10_000_000),
}).strict();
export const clientErrorSchema = z.object({
  platform: z.enum(["web", "android", "ios"]),
  name: z.string().regex(/^[A-Za-z0-9_.]{1,60}$/),
  screen: z.string().max(200),
  frames: z.array(frameSchema).max(30),
}).strict();
export type ClientError = z.infer<typeof clientErrorSchema>;
export const clientErrorAcceptedSchema = z.object({ accepted: z.literal(true) }).strict();

/** Keeps only plain lower case words. What follows a public page's prefix is a shop's address, so it goes too. */
export function screenLabel(path: string): string {
  const parts = (path.split(/[?#]/)[0] ?? "").split("/");
  return parts
    .map((p, i) => {
      if (p === "") return p;
      const before = parts[i - 1];
      return before !== "c" && before !== "widget" && /^[a-z]+(?:-[a-z]+)*$/.test(p) && p.length <= 30 ? p : ":x";
    })
    .join("/")
    .slice(0, 200);
}

/**
 * Code places of a stack, oldest call first. Chrome and Hermes start the stack with the message, so it is cut off; if it cannot be
 * found nothing is sent. Safari and Firefox do not put the message in the stack: only their "name@place" lines are read there.
 */
export function clientFrames(name: string, message: string, stack: string | undefined): ClientError["frames"] {
  if (!stack) return [];
  const hasHeader = stack.startsWith(name) || /^\s+at /m.test(stack);
  let body = stack;
  if (hasHeader && message) {
    const at = stack.indexOf(message);
    if (at < 0) return [];
    body = stack.slice(at + message.length);
  }
  const pattern = hasHeader ? /^\s+at (?:(.+?) \()?(?:address at )?([^()]+):(\d+):(\d+)\)?$/ : /^([^@\s]*)@(\S+):(\d+):(\d+)$/;
  const frames: ClientError["frames"] = [];
  for (const line of body.split("\n")) {
    const m = pattern.exec(line);
    if (!m) continue;
    const file = ((m[2] ?? "").split("?")[0] ?? "").split("/").pop() ?? "";
    const frame = frameSchema.safeParse({ function: (m[1] || "?").replace(/[^A-Za-z0-9_$.<>? [\]]/g, "?").slice(0, 100), filename: file.slice(-120), lineno: Number(m[3]), colno: Number(m[4]) });
    if (frame.success) frames.push(frame.data);
    if (frames.length === 30) break;
  }
  return frames.reverse();
}

export function buildClientError(err: unknown, platform: ClientError["platform"], path: string): ClientError {
  const e = err instanceof Error ? err : null;
  const name = e && /^[A-Za-z0-9_.]{1,60}$/.test(e.name) ? e.name : "Error";
  return { platform, name, screen: screenLabel(path), frames: e ? clientFrames(e.name, e.message, e.stack) : [] };
}

/** One per app. At most 5 reports for each start of the app, and the same crash only once. Never throws. */
export function createClientErrorReporting(max = 5) {
  let send: ((report: ClientError) => Promise<unknown>) | null = null;
  let platform: ClientError["platform"] = "web";
  let path = "";
  let count = 0;
  const seen = new Set<string>();
  return {
    /** Null while nobody is signed in: the server only accepts reports of signed-in people. */
    connect(next: ((report: ClientError) => Promise<unknown>) | null, on: ClientError["platform"]): void {
      send = next;
      platform = on;
    },
    screen(next: string): void {
      path = next;
    },
    report(err: unknown): void {
      try {
        if (!send || count >= max) return;
        const report = buildClientError(err, platform, path);
        const key = `${report.name}|${JSON.stringify(report.frames.at(-1) ?? report.screen)}`;
        if (seen.has(key)) return;
        seen.add(key);
        count += 1;
        void send(report).catch(() => undefined);
      } catch {
        // Reporting a crash must never cause a second one.
      }
    },
  };
}
export const clientErrorReporting = createClientErrorReporting();
