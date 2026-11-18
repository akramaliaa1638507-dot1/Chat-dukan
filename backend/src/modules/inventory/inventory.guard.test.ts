import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks only (no database): they fail when someone weakens the rules that keep stock exact. The behavior is tested by
// stock.test.ts (fake), supabase/tests/inventory.sql and stock.concurrency.test.ts (real database).
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const migration = read("../../../../supabase/migrations/20261109120000_inventory.sql");
const repoSrc = read("./repo.ts");
const stockSrc = read("./stock.ts");
const serviceSrc = read("./service.ts");
const routeSrc = read("../../routes/inventory.ts");

describe("migration 13", () => {
  it("the database itself refuses overselling and negative stock", () => {
    expect(migration).toContain("check (on_hand >= 0");
    expect(migration).toContain("check (reserved >= 0)");
    expect(migration).toContain(
      "inventory_levels_reserved_within_on_hand check (reserved <= on_hand)",
    );
  });

  it("one live hold per order and variant, and a repeated movement key is impossible", () => {
    expect(migration).toMatch(
      /unique index stock_reservations_one_active[^;]*where status = 'active'/,
    );
    expect(migration).toContain(
      "inventory_movements_idempotency unique (shop_id, idempotency_key)",
    );
  });

  it("the ledger is append only: select and insert, never update or delete", () => {
    const grants = [...migration.matchAll(/^grant ([^;]*?) on ([^;]*?) to ([^;]*);/gim)];
    const onMovements = grants.filter(
      (g) => (g[2] ?? "").includes("inventory_movements") && !(g[2] ?? "").includes("sequence"),
    );
    expect(onMovements.length).toBeGreaterThan(0);
    for (const g of onMovements) expect(g[1], g[0]).toMatch(/^select, insert$/);
  });

  it("nothing in the migration grants delete, and level and reservation updates are limited to named columns", () => {
    expect(migration).not.toMatch(/^grant[^;]*\bdelete\b/im);
    expect(migration).toContain("grant update (on_hand, reserved) on public.inventory_levels");
    expect(migration).toContain(
      "grant update (status, release_reason, finished_at) on public.stock_reservations",
    );
    expect(migration).not.toMatch(
      /grant update on public\.(inventory_levels|stock_reservations|inventory_movements)/,
    );
  });

  it("no foreign key points at a table that does not exist yet (orders)", () => {
    expect(migration).not.toMatch(/references public\.orders/);
  });

  it("whole quantities are enforced for units that do not allow fractions on all three tables", () => {
    for (const t of [
      "inventory_levels_whole",
      "stock_reservations_whole",
      "inventory_movements_whole",
    ])
      expect(migration).toContain(t);
  });
});

describe("the only place that changes a level is the repo, with a condition in the statement", () => {
  const updates = [...repoSrc.matchAll(/update public\.inventory_levels set[^`]*`/g)].map(
    (m) => m[0],
  );

  it("there are exactly four level updates (reserve, release, commit, set) and each pins the shop and the variant", () => {
    expect(updates).toHaveLength(4);
    for (const u of updates) expect(u).toContain("where shop_id = $1 and variant_id = $2");
  });

  it("each level update carries its own rule, so the database decides", () => {
    const rules = [
      "and on_hand - reserved >= $3",
      "and reserved >= $3 and on_hand >= $3",
      "and $3 >= reserved",
    ];
    for (const r of rules)
      expect(
        updates.some((u) => u.includes(r)),
        r,
      ).toBe(true);
    expect(
      updates.some((u) =>
        /set reserved = reserved - \$3\s+where[^]*and reserved >= \$3\s+returning/.test(u),
      ),
      "release rule",
    ).toBe(true);
  });

  it("a reservation leaves 'active' only through a statement that requires 'active'", () => {
    const m = repoSrc.match(/update public\.stock_reservations set[^`]*`/);
    expect(m?.[0]).toContain("status = 'active'");
    expect(m?.[0]).toContain("returning");
  });

  it("no other file writes the stock tables", () => {
    const root = new URL("../../", import.meta.url);
    const files = readdirSync(root, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.includes("test-support"));
    for (const f of files) {
      if (f.startsWith("modules/inventory/")) continue;
      const src = readFileSync(new URL(f, root), "utf8");
      expect(src, f).not.toMatch(
        /(insert into|update|delete from)\s+public\.(inventory_levels|stock_reservations|inventory_movements)/,
      );
    }
  });
});

describe("stock operations", () => {
  it("never open their own transaction (the caller's order transaction owns commit and rollback)", () => {
    expect(stockSrc).not.toMatch(/inShopTx|inJobTx|inAgentTx|inUserTx|"begin"|"commit"|"rollback"/);
  });

  it("every level change is followed by a ledger row with a key", () => {
    expect((stockSrc.match(/repo\.insertMovement\(/g) ?? []).length).toBe(3);
    for (const key of ["reserve:", "sale:", "${reason2}:"]) expect(stockSrc, key).toContain(key);
  });

  it("lines are handled in a fixed order", () => {
    expect(stockSrc).toContain(".sort(([a], [b])");
    expect(repoSrc).toContain("order by variant_id for update");
  });

  it("the expiry query skips rows another worker holds", () => {
    expect(repoSrc).toContain("for update skip locked");
  });
});

describe("the routes", () => {
  it("have no way to reserve, release or commit stock, and never import the stock operations", () => {
    expect(routeSrc).not.toMatch(/stock\.js|createStockOps|\.reserve\(|\.release\(|\.commit\(/);
    expect(routeSrc.match(/router\.(get|post|patch|put|delete)\(/g)).toHaveLength(3);
  });

  it("the service changes a level only after locking it and writes the audit entry in the same transaction", () => {
    expect(serviceSrc.indexOf("repo.lockLevel")).toBeLessThan(serviceSrc.indexOf("repo.setOnHand"));
    expect(serviceSrc.indexOf("repo.setOnHand")).toBeLessThan(
      serviceSrc.indexOf("await writeAudit("),
    );
  });
});
