export type MetaSendOutcome = { kind: "ok"; messageId: string } | { kind: "retry_later" } | { kind: "rejected"; reason: "bad_token" | "meta_rejected" };

export interface MetaClient {
  sendText(token: string, recipient: string, text: string): Promise<MetaSendOutcome>;
}

/** Send API (phase 222, docs/22). Never tried against Meta. Errors never carry the token or the text. */
export function createMetaClient(deps: { version: string; fetchFn?: typeof fetch }): MetaClient {
  const fetchFn = deps.fetchFn ?? fetch;
  return {
    async sendText(token, recipient, text) {
      let status: number;
      let body: { message_id?: unknown; error?: { code?: unknown } } | null;
      try {
        const res = await fetchFn(`https://graph.facebook.com/${deps.version}/me/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ recipient: { id: recipient }, messaging_type: "RESPONSE", message: { text } }),
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });
        status = res.status;
        body = (await res.json().catch(() => null)) as typeof body;
      } catch {
        return { kind: "retry_later" };
      }
      if (status >= 200 && status < 300 && typeof body?.message_id === "string") return { kind: "ok", messageId: body.message_id };
      const code = body?.error?.code;
      if (code === 190 || status === 401) return { kind: "rejected", reason: "bad_token" };
      // 4, 32 and 613 are Meta's "too many calls" codes.
      if (status === 429 || status >= 500 || code === 4 || code === 32 || code === 613) return { kind: "retry_later" };
      return { kind: "rejected", reason: "meta_rejected" };
    },
  };
}

/** Parts of at most `max` UTF-8 bytes, so Urdu text stays inside the channel's limit too. */
export function splitByBytes(text: string, max = 1000): string[] {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  for (const ch of text) {
    const n = Buffer.byteLength(ch, "utf8");
    if (size + n > max) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += ch;
    size += n;
  }
  if (part.trim()) parts.push(part);
  return parts;
}
