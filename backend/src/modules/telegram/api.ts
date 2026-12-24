/**
 * Phase 165: the requests a shop's bot makes to Telegram, as plain data (no network here: the caller sends them with its own `fetch`, with a timeout, from the worker).
 * Facts (official Bot API pages setWebhook and sendMessage, and the Bots FAQ): `https://api.telegram.org/bot<token>/<method>`; a failed call answers JSON `{ ok: false, error_code,
 * description }`; sendMessage `text` is 1 to 4096 characters; about one message per second per chat, 20 per minute per group and about 30 per second overall, beyond that 429
 * (`parameters.retry_after` in seconds is from the Bot API "making requests" section, NOT re-read in this phase: check it in phase 167); webhook ports 443, 80, 88, 8443.
 * THE BOT TOKEN IS A PASSWORD: it is only ever put in the URL built here, and nothing here logs it, includes it in an error or returns it in a result.
 */
export const TELEGRAM_API = "https://api.telegram.org";
export const TELEGRAM_MAX_TEXT = 4096;

const TOKEN_SHAPE = /^[0-9]{5,20}:[A-Za-z0-9_-]{20,100}$/;

export function isBotToken(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}
/** The bot id is the number in front of the colon. Null for a malformed token. */
export function botIdOfToken(token: string): string | null {
  return isBotToken(token) ? token.slice(0, token.indexOf(":")) : null;
}

export interface TelegramRequest {
  url: string;
  method: "POST";
  headers: { "content-type": "application/json" };
  body: string;
}

function build(token: string, method: string, params: Record<string, unknown>): TelegramRequest {
  if (!isBotToken(token)) throw new Error("not a bot token");
  return {
    url: `${TELEGRAM_API}/bot${token}/${method}`,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  };
}

export function buildGetMe(token: string): TelegramRequest {
  return build(token, "getMe", {});
}

/** The URL must be HTTPS on a supported port; only `message` updates are asked for; updates that piled up while no webhook was set are dropped (a new connection must not replay old chats). */
export function buildSetWebhook(opts: {
  token: string;
  url: string;
  secret: string;
}): TelegramRequest {
  const u = new URL(opts.url);
  if (u.protocol !== "https:") throw new Error("webhook url must be https");
  if (u.port !== "" && !["443", "80", "88", "8443"].includes(u.port))
    throw new Error("webhook port must be 443, 80, 88 or 8443");
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(opts.secret))
    throw new Error("secret_token has a character Telegram does not accept");
  return build(opts.token, "setWebhook", {
    url: opts.url,
    secret_token: opts.secret,
    allowed_updates: ["message"],
    drop_pending_updates: true,
    max_connections: 20,
  });
}

export function buildDeleteWebhook(token: string): TelegramRequest {
  return build(token, "deleteWebhook", { drop_pending_updates: true });
}

/** Cuts a long reply into parts of at most 4096 characters, at a line break or a space when there is one near the end. Never returns an empty part. */
export function splitText(text: string, max: number = TELEGRAM_MAX_TEXT): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const nl = window.lastIndexOf("\n");
    const sp = window.lastIndexOf(" ");
    let cut = nl > max * 0.5 ? nl : sp > max * 0.5 ? sp : max;
    // Never split a surrogate pair.
    const c = rest.charCodeAt(cut - 1);
    if (c >= 0xd800 && c <= 0xdbff) cut -= 1;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length > 0) out.push(rest);
  return out.filter((p) => p.length > 0);
}

/** One request per part. `chatId` is the customer's chat id as text (digits, may start with `-`). */
export function buildSendMessages(opts: {
  token: string;
  chatId: string;
  text: string;
}): TelegramRequest[] {
  if (!/^-?[0-9]{1,20}$/.test(opts.chatId) || !Number.isSafeInteger(Number(opts.chatId)))
    throw new Error("chat id must be a safe integer");
  return splitText(opts.text).map((part) =>
    build(opts.token, "sendMessage", {
      chat_id: Number(opts.chatId),
      text: part,
      link_preview_options: { is_disabled: true },
    }),
  );
}

/** ONE message of at most 4096 characters (the caller splits long text with `splitText`). */
export function buildSendMessage(opts: {
  token: string;
  chatId: string;
  text: string;
}): TelegramRequest {
  if (!/^-?[0-9]{1,20}$/.test(opts.chatId) || !Number.isSafeInteger(Number(opts.chatId)))
    throw new Error("chat id must be a safe integer");
  if (opts.text.length < 1 || opts.text.length > TELEGRAM_MAX_TEXT)
    throw new Error("text must be 1 to 4096 characters");
  return build(opts.token, "sendMessage", {
    chat_id: Number(opts.chatId),
    text: opts.text,
    link_preview_options: { is_disabled: true },
  });
}

export type TelegramOutcome =
  | { kind: "ok"; messageId: string | null }
  | { kind: "retry_later"; afterSeconds: number | null }
  | {
      kind: "failed";
      reason: "bot_blocked" | "chat_not_found" | "bad_token" | "bad_request" | "unknown";
      status: number | null;
    };

/** Reads Telegram's answer to ONE call. The description text is never kept (it can echo the request). */
export function readResponse(status: number, body: unknown): TelegramOutcome {
  const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
  if (status >= 200 && status < 300 && b?.["ok"] === true) {
    const r =
      typeof b["result"] === "object" && b["result"] !== null
        ? (b["result"] as Record<string, unknown>)
        : null;
    const id = r?.["message_id"];
    return {
      kind: "ok",
      messageId: typeof id === "number" && Number.isSafeInteger(id) ? String(id) : null,
    };
  }
  if (status === 429) {
    const p =
      typeof b?.["parameters"] === "object" && b["parameters"] !== null
        ? (b["parameters"] as Record<string, unknown>)
        : null;
    const after = p?.["retry_after"];
    return {
      kind: "retry_later",
      afterSeconds:
        typeof after === "number" && Number.isFinite(after) && after >= 0 && after < 86_400
          ? Math.ceil(after)
          : null,
    };
  }
  if (status >= 500) return { kind: "retry_later", afterSeconds: null };
  const description = typeof b?.["description"] === "string" ? b["description"].toLowerCase() : "";
  if (status === 401) return { kind: "failed", reason: "bad_token", status };
  if (status === 403) return { kind: "failed", reason: "bot_blocked", status };
  if (status === 400 && description.includes("chat not found"))
    return { kind: "failed", reason: "chat_not_found", status };
  if (status === 400) return { kind: "failed", reason: "bad_request", status };
  return { kind: "failed", reason: "unknown", status: Number.isFinite(status) ? status : null };
}
