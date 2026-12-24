import { describe, expect, it } from "vitest";
import type { ApiClient } from "../api/client.js";
import {
  addCustomerAddress,
  createCustomer,
  createMessageMediaLink,
  deleteCustomerAddress,
  getConversation,
  getCustomer,
  listConversationMessages,
  listConversations,
  listCustomers,
  markConversationRead,
  sendConversationMessage,
  updateConversation,
  updateCustomer,
  updateCustomerAddress,
} from "../api/endpoints.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID = "00000000-0000-4000-8000-0000000000c1";

/** Records the call and answers with a fixed value; the schema is not applied (the server contract is tested in the backend). */
function recorder(): {
  client: ApiClient;
  calls: { method: string; path: string; body?: unknown }[];
} {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const answer = (method: string) => (path: string, a: unknown, b?: unknown) => {
    calls.push({ method, path, ...(method === "GET" || method === "DELETE" ? {} : { body: a }) });
    void b;
    return Promise.resolve(null as never);
  };
  const client: ApiClient = {
    get: ((path: string) => answer("GET")(path, undefined)) as ApiClient["get"],
    post: answer("POST") as ApiClient["post"],
    put: answer("PUT") as ApiClient["put"],
    patch: answer("PATCH") as ApiClient["patch"],
    delete: ((path: string) => answer("DELETE")(path, undefined)) as ApiClient["delete"],
  };
  return { client, calls };
}

describe("customers", () => {
  it("builds the paths and sends only the query keys that are set", async () => {
    const { client, calls } = recorder();
    await listCustomers(client, SHOP);
    await listCustomers(client, SHOP, { q: "ayesha khan", limit: 20, offset: 40 });
    await getCustomer(client, SHOP, ID);
    expect(calls.map((c) => c.path)).toEqual([
      `/v1/shops/${SHOP}/customers`,
      `/v1/shops/${SHOP}/customers?q=ayesha+khan&limit=20&offset=40`,
      `/v1/shops/${SHOP}/customers/${ID}`,
    ]);
  });

  it("uses the right verb for each change, and DELETE for an address", async () => {
    const { client, calls } = recorder();
    await createCustomer(client, SHOP, { display_name: "Bilal" });
    await updateCustomer(client, SHOP, ID, { email: null });
    await addCustomerAddress(client, SHOP, ID, {
      country_code: "PK",
      city: "Lahore",
      line1: "House 1",
    });
    await updateCustomerAddress(client, SHOP, ID, "addr-1", { is_default: true });
    await deleteCustomerAddress(client, SHOP, ID, "addr-1");
    expect(calls.map((c) => `${c.method} ${c.path.replace(`/v1/shops/${SHOP}`, "")}`)).toEqual([
      "POST /customers",
      `PATCH /customers/${ID}`,
      `POST /customers/${ID}/addresses`,
      `PATCH /customers/${ID}/addresses/addr-1`,
      `DELETE /customers/${ID}/addresses/addr-1`,
    ]);
    expect(calls[1]?.body).toEqual({ email: null });
  });

  it("encodes an id that is not a plain uuid instead of letting it change the path", async () => {
    const { client, calls } = recorder();
    await getCustomer(client, SHOP, "../x?y=1");
    expect(calls[0]?.path).toBe(`/v1/shops/${SHOP}/customers/..%2Fx%3Fy%3D1`);
  });
});

describe("conversations", () => {
  it("lists with filters as query keys, booleans as text", async () => {
    const { client, calls } = recorder();
    await listConversations(client, SHOP, {
      status: "open",
      unread: true,
      unassigned: false,
      q: "03",
      limit: 30,
      offset: 0,
    });
    expect(calls[0]?.path).toBe(
      `/v1/shops/${SHOP}/conversations?status=open&unassigned=false&unread=true&q=03&limit=30&offset=0`,
    );
  });

  it("reads one conversation and pages its messages with the cursor", async () => {
    const { client, calls } = recorder();
    await getConversation(client, SHOP, ID);
    await listConversationMessages(client, SHOP, ID, { limit: 30 });
    await listConversationMessages(client, SHOP, ID, { before: "m-9", limit: 30 });
    expect(calls.map((c) => c.path)).toEqual([
      `/v1/shops/${SHOP}/conversations/${ID}`,
      `/v1/shops/${SHOP}/conversations/${ID}/messages?limit=30`,
      `/v1/shops/${SHOP}/conversations/${ID}/messages?before=m-9&limit=30`,
    ]);
  });

  it("replies, changes and marks read with the right verbs and bodies", async () => {
    const { client, calls } = recorder();
    await sendConversationMessage(client, SHOP, ID, {
      text: "Salam",
      idempotency_key: "30000000-0000-4000-8000-000000000001",
    });
    await updateConversation(client, SHOP, ID, { assigned_membership_id: "me" });
    await markConversationRead(client, SHOP, ID);
    expect(
      calls.map(
        (c) => `${c.method} ${c.path.replace(`/v1/shops/${SHOP}/conversations/${ID}`, "")}`,
      ),
    ).toEqual(["POST /messages", "PATCH ", "POST /read"]);
    expect(calls[0]?.body).toEqual({
      text: "Salam",
      idempotency_key: "30000000-0000-4000-8000-000000000001",
    });
  });
});

describe("file links (phase 22F)", () => {
  it("asks for a new link with a POST that carries nothing, for one message of one conversation", async () => {
    const { client, calls } = recorder();
    await createMessageMediaLink(client, SHOP, ID, "00000000-0000-4000-8000-0000000000d2");
    expect(calls).toEqual([
      {
        method: "POST",
        path: `/v1/shops/${SHOP}/conversations/${ID}/messages/00000000-0000-4000-8000-0000000000d2/media-link`,
        body: {},
      },
    ]);
  });
  it("escapes the ids it is given", async () => {
    const { client, calls } = recorder();
    await createMessageMediaLink(client, SHOP, "a/b", "c d");
    expect(calls[0]?.path).toBe(`/v1/shops/${SHOP}/conversations/a%2Fb/messages/c%20d/media-link`);
  });
});
