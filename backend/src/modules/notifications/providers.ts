/**
 * The two outside services of phase 23-3: SendGrid (email) and Expo (phone push). Rules, as for the Graph client: a key or a token is never logged,
 * never put in an error message and never returned; a failure carries only a kind and a status number; every call has a time limit; nothing here runs
 * inside a database transaction (the caller makes sure). Facts used (public guides, NOT yet checked against the providers' own documentation, brief
 * item 249): SendGrid `POST https://api.sendgrid.com/v3/mail/send` answers 202; Expo `POST https://exp.host/--/api/v2/push/send` answers a list of
 * tickets, and a ticket with details.error "DeviceNotRegistered" means the token is dead.
 */
export class DeliveryError extends Error {
  override readonly name = "DeliveryError";
  constructor(
    /** "rejected": the provider said no (4xx, except 429). "unavailable": no answer, 429, a server error or an answer we cannot read. */
    readonly kind: "rejected" | "unavailable",
    readonly status: number | null,
  ) {
    super(`delivery ${kind}${status === null ? "" : ` ${status}`}`);
  }
}

export interface EmailSender {
  send(to: string, message: { subject: string; text: string }): Promise<void>;
}
export interface PushSender {
  /** Returns the tokens Expo says are dead, so the caller can switch them off. */
  send(
    tokens: readonly string[],
    message: { title: string; body: string; data: Record<string, string> },
  ): Promise<{ invalidTokens: string[] }>;
}

interface Options {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function call(
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch {
    throw new DeliveryError("unavailable", null);
  }
  if (res.status >= 500 || res.status === 429) throw new DeliveryError("unavailable", res.status);
  if (res.status >= 400) throw new DeliveryError("rejected", res.status);
  return res;
}

export function createSendGridSender(
  opts: Options & { apiKey: string; from: string },
): EmailSender {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  return {
    async send(to, message) {
      await call(
        doFetch,
        "https://api.sendgrid.com/v3/mail/send",
        {
          method: "POST",
          headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: to }] }],
            from: { email: opts.from },
            subject: message.subject,
            content: [{ type: "text/plain", value: message.text }],
          }),
        },
        timeoutMs,
      );
    },
  };
}

export function createExpoSender(opts: Options & { accessToken?: string }): PushSender {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  return {
    async send(tokens, message) {
      if (tokens.length === 0) return { invalidTokens: [] };
      const res = await call(
        doFetch,
        "https://exp.host/--/api/v2/push/send",
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            ...(opts.accessToken ? { authorization: `Bearer ${opts.accessToken}` } : {}),
          },
          body: JSON.stringify(
            tokens.map((to) => ({
              to,
              title: message.title,
              body: message.body,
              data: message.data,
              sound: "default",
            })),
          ),
        },
        timeoutMs,
      );
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        throw new DeliveryError("unavailable", res.status);
      }
      const data = (json as { data?: unknown } | null)?.data;
      if (!Array.isArray(data)) throw new DeliveryError("unavailable", res.status);
      const invalidTokens: string[] = [];
      data.forEach((ticket: unknown, i: number) => {
        const t = ticket as { status?: unknown; details?: { error?: unknown } } | null;
        const token = tokens[i];
        if (
          token !== undefined &&
          t?.status === "error" &&
          t.details?.error === "DeviceNotRegistered"
        )
          invalidTokens.push(token);
      });
      return { invalidTokens };
    },
  };
}
