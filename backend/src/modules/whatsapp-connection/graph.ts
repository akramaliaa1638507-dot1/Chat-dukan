/**
 * The three calls to Meta's Graph API that connecting a WhatsApp number needs (phase 22B). Facts used (public guides, NOT yet checked
 * against Meta's own documentation, brief item 209):
 *  - `GET /oauth/access_token` with client_id, client_secret and the `code` from the browser gives the business token;
 *  - `GET /{waba_id}/phone_numbers` with that token lists the numbers the token can reach: this is the server side proof that the ids
 *    sent by the browser belong to what the merchant really authorized (browser ids alone prove nothing);
 *  - `POST /{waba_id}/subscribed_apps` subscribes THIS app to the account, so its messages reach our webhook;
 *  - `POST /{phone_number_id}/messages` sends a text (phase 22C); the answer holds `messages[0].id`.
 * Rules: the token and the app secret are never logged, never put in an error message and never returned. A failure carries only a kind
 * and a status number. Every call has a time limit. Nothing here runs inside a database transaction (the caller makes sure).
 */
export class GraphError extends Error {
  override readonly name = "GraphError";
  constructor(
    /** "rejected": Meta answered no (4xx). "unavailable": no answer, a server error, or an answer we cannot read. */
    readonly kind: "rejected" | "unavailable",
    readonly status: number | null,
  ) {
    super(`graph ${kind}${status === null ? "" : ` ${status}`}`);
  }
}

export interface GraphPhone {
  id: string;
  display_phone_number: string | null;
  verified_name: string | null;
}

export interface GraphClient {
  exchangeCode(code: string): Promise<string>;
  phoneNumbers(token: string, wabaId: string): Promise<GraphPhone[]>;
  subscribeApp(token: string, wabaId: string): Promise<void>;
  /** Sends one plain text to a customer (phase 22C). Returns the id Meta gives the message (starts with "wamid."). */
  sendText(token: string, phoneNumberId: string, to: string, text: string): Promise<string>;
}

export interface GraphOptions {
  appId: string;
  appSecret: string;
  /** For example "v23.0": set in the environment on purpose, never guessed here. */
  version: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export function createGraphClient(opts: GraphOptions): GraphClient {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = `https://graph.facebook.com/${opts.version}`;
  const timeoutMs = opts.timeoutMs ?? 10_000;

  async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await doFetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch {
      throw new GraphError("unavailable", null);
    }
    // Too many requests (429) is "try later", like a server error; every other 4xx is a final no.
    if (!res.ok)
      throw new GraphError(
        res.status >= 400 && res.status < 500 && res.status !== 429 ? "rejected" : "unavailable",
        res.status,
      );
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new GraphError("unavailable", res.status);
    }
    const r = rec(body);
    if (!r) throw new GraphError("unavailable", res.status);
    return r;
  }

  const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

  return {
    async exchangeCode(code) {
      const url = new URL(`${base}/oauth/access_token`);
      url.searchParams.set("client_id", opts.appId);
      url.searchParams.set("client_secret", opts.appSecret);
      url.searchParams.set("code", code);
      const token = str((await call(url.toString(), { method: "GET" }))["access_token"]);
      if (!token) throw new GraphError("unavailable", null);
      return token;
    },

    async phoneNumbers(token, wabaId) {
      const url = `${base}/${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`;
      const data = (await call(url, { method: "GET", headers: bearer(token) }))["data"];
      const out: GraphPhone[] = [];
      for (const item of Array.isArray(data) ? data : []) {
        const r = rec(item);
        const id = str(r?.["id"]);
        if (id)
          out.push({
            id,
            display_phone_number: str(r?.["display_phone_number"]),
            verified_name: str(r?.["verified_name"]),
          });
      }
      return out;
    },

    async subscribeApp(token, wabaId) {
      const body = await call(`${base}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
        method: "POST",
        headers: bearer(token),
      });
      if (body["success"] !== true) throw new GraphError("rejected", null);
    },

    async sendText(token, phoneNumberId, to, text) {
      const body = await call(`${base}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: "POST",
        headers: { ...bearer(token), "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { preview_url: false, body: text },
        }),
      });
      const first = Array.isArray(body["messages"]) ? rec(body["messages"][0]) : null;
      const id = str(first?.["id"]);
      // A 200 without an id: we cannot know whether it was sent. Not retried (a retry could send it twice); the merchant sees it as failed.
      if (!id) throw new GraphError("rejected", null);
      return id;
    },
  };
}
