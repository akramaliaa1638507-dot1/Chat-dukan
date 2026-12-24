import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import {
  MEMORY_CONTEXT_HEADER,
  MEMORY_CONTEXT_MAX_CHARS,
  MEMORY_CONTEXT_MAX_ITEMS,
  buildMemoryContext,
  createMemoryContextProvider,
} from "./memory-context.js";

const item = (content: string, kind: "business_fact" | "operating_note" = "business_fact") => ({
  kind,
  content,
});

describe("buildMemoryContext", () => {
  it("is null when there is nothing to say", () => {
    expect(buildMemoryContext([])).toBeNull();
    expect(buildMemoryContext([item("   ")])).toBeNull();
  });
  it("one line: the header, then the items as data marked untrusted, with no id, author or date", () => {
    const t = buildMemoryContext([
      item("We close on Fridays"),
      item("Greet in Urdu", "operating_note"),
    ]) as string;
    expect(t.startsWith(MEMORY_CONTEXT_HEADER + "\n")).toBe(true);
    expect(t.split("\n")).toHaveLength(2);
    expect(JSON.parse(t.split("\n")[1] as string)).toEqual({
      items: [
        { kind: "business_fact", text_untrusted: "We close on Fridays" },
        { kind: "operating_note", text_untrusted: "Greet in Urdu" },
      ],
    });
    expect(t).not.toMatch(/created|expires|author|"id"/);
  });
  it("cuts a long item, makes a text with new lines one line, and keeps at most 20 items", () => {
    const t = buildMemoryContext([item("a ".repeat(400)), item("line one\nline two")]) as string;
    const parsed = JSON.parse(t.split("\n")[1] as string) as {
      items: { text_untrusted: string }[];
    };
    expect(parsed.items[0]?.text_untrusted.length).toBeLessThanOrEqual(310); // 300 characters and the cut mark
    expect(parsed.items[1]?.text_untrusted).toBe("line one line two");
    const many = Array.from({ length: 30 }, (_, i) => item(`Fact ${i}`));
    expect(
      (
        JSON.parse((buildMemoryContext(many) as string).split("\n")[1] as string) as {
          items: unknown[];
        }
      ).items,
    ).toHaveLength(MEMORY_CONTEXT_MAX_ITEMS);
  });
  it("stays under the cap and drops the oldest items first", () => {
    const big = Array.from({ length: 20 }, (_, i) => item(`${i} ` + "word ".repeat(55)));
    const t = buildMemoryContext(big) as string;
    expect(t.length).toBeLessThanOrEqual(MEMORY_CONTEXT_MAX_CHARS);
    const items = (
      JSON.parse(t.split("\n")[1] as string) as { items: { text_untrusted: string }[] }
    ).items;
    expect(items.length).toBeLessThan(20);
    expect(items[0]?.text_untrusted.startsWith("0 ")).toBe(true);
  });
});

describe("memory context provider", () => {
  it("reads the live items of the shop it is given", async () => {
    const asked: unknown[][] = [];
    const p = createMemoryContextProvider({
      reads: {
        live: async (_q, shop, limit) => {
          asked.push([shop, limit]);
          return [item("We ship on Mondays")];
        },
      },
    });
    expect(await p.build({} as Queryable, "shop-1")).toContain("We ship on Mondays");
    expect(asked).toEqual([["shop-1", 20]]);
  });
});

describe("memory context guards", () => {
  const src = readFileSync(new URL("./memory-context.ts", import.meta.url), "utf8");
  it("reads one table, only live items of one shop, and writes nothing", () => {
    expect(src.match(/public\.\w+/g)).toEqual(["public.ai_memory_items"]);
    expect(src).toContain("where shop_id = $1 and expires_at > now()");
    expect(src).not.toMatch(/\b(insert|update|delete)\b into|update public|delete from/);
  });
});
