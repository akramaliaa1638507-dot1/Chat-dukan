import {
  buildDeleteWebhook,
  buildGetMe,
  buildSendMessage,
  buildSetWebhook,
  readResponse,
} from "./api.js";
import type { TelegramOutcome, TelegramRequest } from "./api.js";

/**
 * Phase 167: the three calls the connection flow makes to Telegram (docs/14), with a timeout and no redirects. The request builders and the reader of the answers are in
 * api.ts (pure); this file only sends. Errors carry a short `reason` and the status, never the token, the URL or Telegram's own text.
 */
export class TelegramError extends Error {
  override readonly name = "TelegramError";
  constructor(
    readonly kind: "rejected" | "unavailable",
    readonly reason: string,
    readonly status: number | null,
  ) {
    super(`telegram ${kind}: ${reason}`);
  }
}

export interface TelegramBotInfo {
  id: string;
  username: string | null;
  name: string;
}

export interface TelegramClient {
  getMe(token: string): Promise<TelegramBotInfo>;
  setWebhook(token: string, url: string, secret: string): Promise<void>;
  deleteWebhook(token: string): Promise<void>;
  /** ONE message (at most 4096 characters). Never throws for Telegram's answers: the outcome says ok, try later or a final failure. A network error is `retry_later`. */
  sendText(token: string, chatId: string, text: string): Promise<TelegramOutcome>;
}

export function createTelegramClient(
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): TelegramClient {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;

  async function send(req: TelegramRequest): Promise<{ status: number; body: unknown }> {
    let res: Response;
    try {
      res = await doFetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch {
      throw new TelegramError("unavailable", "network", null);
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  }

  function check(status: number, body: unknown): void {
    const out = readResponse(status, body);
    if (out.kind === "ok") return;
    if (out.kind === "retry_later") throw new TelegramError("unavailable", "retry_later", status);
    throw new TelegramError("rejected", out.reason, out.status);
  }

  return {
    async getMe(token) {
      const { status, body } = await send(buildGetMe(token));
      check(status, body);
      const r =
        typeof body === "object" && body !== null ? (body as { result?: unknown }).result : null;
      const o = typeof r === "object" && r !== null ? (r as Record<string, unknown>) : null;
      const id = o?.["id"];
      if (
        o === null ||
        typeof id !== "number" ||
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        o["is_bot"] !== true
      )
        throw new TelegramError("rejected", "not_a_bot", status);
      const username = o["username"];
      const first = o["first_name"];
      return {
        id: String(id),
        username:
          typeof username === "string" && /^[A-Za-z0-9_]{1,64}$/.test(username) ? username : null,
        name: typeof first === "string" ? first.slice(0, 100) : "",
      };
    },
    async setWebhook(token, url, secret) {
      const { status, body } = await send(buildSetWebhook({ token, url, secret }));
      check(status, body);
    },
    async sendText(token, chatId, text) {
      let res: { status: number; body: unknown };
      try {
        res = await send(buildSendMessage({ token, chatId, text }));
      } catch (err) {
        if (err instanceof TelegramError) return { kind: "retry_later", afterSeconds: null };
        throw err;
      }
      return readResponse(res.status, res.body);
    },
    async deleteWebhook(token) {
      const { status, body } = await send(buildDeleteWebhook(token));
      check(status, body);
    },
  };
}
