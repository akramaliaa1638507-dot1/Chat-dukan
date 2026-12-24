import { beforeEach, describe, expect, it } from "vitest";
import { FakeMemoryRepo } from "../../../test-support/fake-memory.js";
import { FakePrivacyEnv } from "../../../test-support/fake-privacy.js";
import { createMemoryService, mapMemoryDbError } from "./service.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";
const DAY = 24 * 3600 * 1000;

let repo: FakeMemoryRepo;
let service: ReturnType<typeof createMemoryService>;

beforeEach(() => {
  repo = new FakeMemoryRepo();
  service = createMemoryService({ tx: new FakePrivacyEnv().tx, repo });
});

describe("memory service", () => {
  it("lists only the items of its own shop, with the item limit", async () => {
    repo.seed(SHOP, "business_fact", "We close on Fridays");
    repo.seed(OTHER, "business_fact", "Other shop secret rule");
    const l = await service.list(USER, { id: SHOP });
    expect(l.items.map((i) => i.content)).toEqual(["We close on Fridays"]);
    expect(l.max_items).toBe(100);
    expect(l.items[0]?.expired).toBe(false);
  });

  it("adds an item with a 12 month expiry and answers a repeated text with memory_exists", async () => {
    const a = await service.add(
      USER,
      { id: SHOP },
      { kind: "merchant_preference", content: "Always greet in Urdu" },
    );
    expect(a.source).toBe("human");
    const months = (new Date(a.expires_at).getTime() - Date.now()) / (30 * DAY);
    expect(months).toBeGreaterThan(11.9);
    expect(months).toBeLessThan(12.1);
    await expect(
      service.add(
        USER,
        { id: SHOP },
        { kind: "merchant_preference", content: "Always greet in Urdu" },
      ),
    ).rejects.toMatchObject({ status: 409, code: "memory_exists" });
  });

  it("the same text in two shops is two items", async () => {
    await service.add(USER, { id: SHOP }, { kind: "business_fact", content: "We ship on Mondays" });
    await service.add(
      USER,
      { id: OTHER },
      { kind: "business_fact", content: "We ship on Mondays" },
    );
    expect(repo.items).toHaveLength(2);
  });

  it("adding first deletes items that expired more than 90 days ago, and keeps newer expired ones", async () => {
    repo.seed(SHOP, "operating_note", "Very old note", -100 * DAY);
    repo.seed(SHOP, "operating_note", "Recently expired note", -10 * DAY);
    await service.add(USER, { id: SHOP }, { kind: "business_fact", content: "A new fact" });
    expect(repo.items.map((i) => i.content).sort()).toEqual([
      "A new fact",
      "Recently expired note",
    ]);
    const listed = await service.list(USER, { id: SHOP });
    expect(listed.items.find((i) => i.content === "Recently expired note")?.expired).toBe(true);
  });

  it("the 101st live item is refused with memory_full", async () => {
    for (let i = 0; i < 100; i += 1) repo.seed(SHOP, "business_fact", `Fact ${i}`);
    await expect(
      service.add(USER, { id: SHOP }, { kind: "business_fact", content: "One too many" }),
    ).rejects.toMatchObject({ status: 409, code: "memory_full" });
  });

  it("changes kind and text, and renews an expired item", async () => {
    const id = repo.seed(SHOP, "business_fact", "Old text", -DAY);
    const u = await service.update(USER, { id: SHOP }, id, {
      content: "New text",
      kind: "operating_note",
      renew: true,
    });
    expect(u).toMatchObject({ content: "New text", kind: "operating_note", expired: false });
  });

  it("an item of another shop is a plain 404 for change and delete", async () => {
    const id = repo.seed(OTHER, "business_fact", "Not yours to touch");
    await expect(
      service.update(USER, { id: SHOP }, id, { content: "Hacked" }),
    ).rejects.toMatchObject({ status: 404, code: "memory_not_found" });
    await expect(service.remove(USER, { id: SHOP }, id)).rejects.toMatchObject({
      status: 404,
      code: "memory_not_found",
    });
    expect(repo.items[0]?.content).toBe("Not yours to touch");
  });

  it("deletes an item for good", async () => {
    const id = repo.seed(SHOP, "business_fact", "To delete soon");
    await service.remove(USER, { id: SHOP }, id);
    expect(repo.items).toHaveLength(0);
  });

  it("maps the database refusals", () => {
    expect(mapMemoryDbError({ code: "CD033" })).toMatchObject({ status: 403 });
    expect(mapMemoryDbError({ code: "CD030" })).toMatchObject({ status: 403 });
    expect(mapMemoryDbError({ code: "CD036" })).toMatchObject({ status: 409, code: "memory_full" });
    expect(mapMemoryDbError({ code: "23505" })).toMatchObject({
      status: 409,
      code: "memory_exists",
    });
    expect(mapMemoryDbError({ code: "23514" })).toMatchObject({ status: 422 });
    const other = new Error("boom");
    expect(mapMemoryDbError(other)).toBe(other);
  });
});
