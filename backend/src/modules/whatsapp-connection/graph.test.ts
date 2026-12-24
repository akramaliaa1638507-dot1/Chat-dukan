import { describe, expect, it } from "vitest";
import { GraphError, createGraphClient } from "./graph.js";

type Call = { url: string; init: RequestInit };

function client(respond: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = ((url: string | URL, init?: RequestInit) => {
    const c = { url: String(url), init: init ?? {} };
    calls.push(c);
    return Promise.resolve(respond(c));
  }) as typeof fetch;
  return {
    calls,
    graph: createGraphClient({
      appId: "12345678",
      appSecret: "app-secret-VALUE",
      version: "v99.0",
      fetchImpl,
    }),
  };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const failure = async (p: Promise<unknown>): Promise<GraphError> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof GraphError) return e;
    throw e;
  }
  throw new Error("expected a GraphError");
};

describe("exchangeCode", () => {
  it("asks for the token with the app id, the app secret and the code, and returns the token", async () => {
    const { graph, calls } = client(() => json({ access_token: "tok-1" }));
    expect(await graph.exchangeCode("the-code")).toBe("tok-1");
    const url = new URL(calls[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://graph.facebook.com/v99.0/oauth/access_token");
    expect(url.searchParams.get("client_id")).toBe("12345678");
    expect(url.searchParams.get("client_secret")).toBe("app-secret-VALUE");
    expect(url.searchParams.get("code")).toBe("the-code");
    expect(calls[0]?.init.redirect).toBe("error");
  });

  it("a 4xx is rejected, a 5xx or a network failure or a body we cannot read is unavailable, and no error carries the secret", async () => {
    const cases: [() => Response | Promise<Response>, "rejected" | "unavailable"][] = [
      [() => json({ error: { message: "bad code app-secret-VALUE" } }, 400), "rejected"],
      [() => json({}, 500), "unavailable"],
      [() => new Response("not json", { status: 200 }), "unavailable"],
      [() => json({ nothing: true }), "unavailable"],
      [() => Promise.reject(new Error("socket hang up app-secret-VALUE")), "unavailable"],
    ];
    for (const [respond, kind] of cases) {
      const { graph } = client(respond);
      const err = await failure(graph.exchangeCode("c"));
      expect(err.kind).toBe(kind);
      expect(err.message).not.toContain("app-secret-VALUE");
    }
  });
});

describe("phoneNumbers", () => {
  it("lists the numbers, skips entries without an id, and sends the token as a bearer header", async () => {
    const { graph, calls } = client(() =>
      json({
        data: [
          { id: "111", display_phone_number: "+92 300", verified_name: "Alpha" },
          { display_phone_number: "no id" },
          { id: "222" },
        ],
      }),
    );
    expect(await graph.phoneNumbers("tok", "9876")).toEqual([
      { id: "111", display_phone_number: "+92 300", verified_name: "Alpha" },
      { id: "222", display_phone_number: null, verified_name: null },
    ]);
    expect(calls[0]?.url).toContain("/v99.0/9876/phone_numbers?");
    expect((calls[0]?.init.headers as Record<string, string>)["Authorization"]).toBe("Bearer tok");
    expect(calls[0]?.url).not.toContain("tok");
  });

  it("a body without a list is an empty list", async () => {
    const { graph } = client(() => json({}));
    expect(await graph.phoneNumbers("tok", "9876")).toEqual([]);
  });
});

describe("subscribeApp", () => {
  it("posts to the account's subscribed apps and accepts success true", async () => {
    const { graph, calls } = client(() => json({ success: true }));
    await graph.subscribeApp("tok", "9876");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.url).toBe("https://graph.facebook.com/v99.0/9876/subscribed_apps");
  });

  it("success false is rejected", async () => {
    const { graph } = client(() => json({ success: false }));
    expect((await failure(graph.subscribeApp("tok", "9876"))).kind).toBe("rejected");
  });
});

describe("sendText", () => {
  it("posts the text to the number's messages and returns the message id", async () => {
    const { graph, calls } = client(() =>
      json({ messaging_product: "whatsapp", messages: [{ id: "wamid.XYZ" }] }),
    );
    expect(await graph.sendText("tok", "5550001", "923001234567", "salam")).toBe("wamid.XYZ");
    expect(calls[0]?.url).toBe("https://graph.facebook.com/v99.0/5550001/messages");
    expect(calls[0]?.init.method).toBe("POST");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer tok");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "923001234567",
      type: "text",
      text: { preview_url: false, body: "salam" },
    });
    expect(calls[0]?.url).not.toContain("tok");
  });

  it("a 4xx is rejected (final), too many requests and a server error are unavailable (try again)", async () => {
    for (const [status, kind] of [
      [400, "rejected"],
      [403, "rejected"],
      [429, "unavailable"],
      [500, "unavailable"],
    ] as const) {
      const { graph } = client(() => json({ error: {} }, status));
      expect((await failure(graph.sendText("t", "1", "2", "x"))).kind, String(status)).toBe(kind);
    }
  });

  it("an answer without a message id is rejected, never retried (a retry could send twice)", async () => {
    const { graph } = client(() => json({ messages: [] }));
    expect((await failure(graph.sendText("t", "1", "2", "x"))).kind).toBe("rejected");
  });
});

describe("templates", () => {
  it("createTemplate posts the body with its examples and the category in capitals, and returns Meta's id and status", async () => {
    const { graph, calls } = client(() =>
      json({ id: "tpl-9", status: "PENDING", category: "UTILITY" }),
    );
    expect(
      await graph.createTemplate("tok", "777", {
        name: "order_ready",
        language: "en",
        category: "utility",
        body: "Hi {{1}}",
        examples: ["Ayesha"],
      }),
    ).toEqual({ id: "tpl-9", status: "PENDING" });
    expect(calls[0]?.url).toBe("https://graph.facebook.com/v99.0/777/message_templates");
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      name: "order_ready",
      language: "en",
      category: "UTILITY",
      components: [{ type: "BODY", text: "Hi {{1}}", example: { body_text: [["Ayesha"]] } }],
    });
  });

  it("createTemplate leaves out the example when the body has no placeholder, and an answer without an id is unavailable", async () => {
    const { graph, calls } = client(() => json({ id: "tpl-9" }));
    expect(
      (
        await graph.createTemplate("tok", "777", {
          name: "plain",
          language: "ur",
          category: "marketing",
          body: "Hello",
          examples: [],
        })
      ).status,
    ).toBe("PENDING");
    expect(JSON.parse(String(calls[0]?.init.body)).components).toEqual([
      { type: "BODY", text: "Hello" },
    ]);
    const bad = client(() => json({}));
    expect(
      (
        await failure(
          bad.graph.createTemplate("tok", "777", {
            name: "plain",
            language: "ur",
            category: "marketing",
            body: "Hello",
            examples: [],
          }),
        )
      ).kind,
    ).toBe("unavailable");
  });

  it("listTemplates reads id, name, language, status and the reason, and skips incomplete entries", async () => {
    const { graph, calls } = client(() =>
      json({
        data: [
          { id: "1", name: "a", language: "en", status: "APPROVED" },
          {
            id: "2",
            name: "b",
            language: "en",
            status: "REJECTED",
            rejected_reason: "INVALID_FORMAT",
          },
          { id: "3", name: "c" },
        ],
      }),
    );
    expect(await graph.listTemplates("tok", "777")).toEqual([
      { id: "1", name: "a", language: "en", status: "APPROVED", rejected_reason: null },
      { id: "2", name: "b", language: "en", status: "REJECTED", rejected_reason: "INVALID_FORMAT" },
    ]);
    expect(calls[0]?.url).toContain("/v99.0/777/message_templates?");
  });

  it("sendTemplate posts the name, the language and the values as body parameters", async () => {
    const { graph, calls } = client(() => json({ messages: [{ id: "wamid.T1" }] }));
    expect(
      await graph.sendTemplate("tok", "5550001", "923001234567", {
        name: "order_ready",
        language: "en",
        params: ["Ayesha", "A-17"],
      }),
    ).toBe("wamid.T1");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "923001234567",
      type: "template",
      template: {
        name: "order_ready",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Ayesha" },
              { type: "text", text: "A-17" },
            ],
          },
        ],
      },
    });
  });

  it("sendTemplate with no values sends no components, and an answer without an id is rejected (never retried)", async () => {
    const ok = client(() => json({ messages: [{ id: "wamid.T2" }] }));
    await ok.graph.sendTemplate("tok", "1", "2", { name: "plain", language: "en", params: [] });
    expect(JSON.parse(String(ok.calls[0]?.init.body)).template.components).toEqual([]);
    const bad = client(() => json({ messages: [] }));
    expect(
      (
        await failure(
          bad.graph.sendTemplate("tok", "1", "2", { name: "plain", language: "en", params: [] }),
        )
      ).kind,
    ).toBe("rejected");
  });
});
