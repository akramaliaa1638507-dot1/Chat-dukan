import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { pgInventoryRepo } from "./repo.js";
import { StockShortError, createStockOps } from "./stock.js";

/**
 * Real concurrency test (docs/01 section 27). It needs a LOCAL Supabase database with all migrations applied and runs only
 * when TEST_DATABASE_URL is set (a connection that may SET ROLE app_api and app_worker, for example the local `postgres` user).
 * Without it the whole file is skipped, EXCEPT in CI's database job, which sets REQUIRE_TEST_DATABASE=1: there a missing
 * database is a failure, so this test can never be skipped silently. Written without a database: NOT run.
 */
const url = process.env["TEST_DATABASE_URL"];
const run = url ? describe : describe.skip;

if (!url && process.env["REQUIRE_TEST_DATABASE"] === "1") {
  describe("stock under real concurrency (database required)", () => {
    it("TEST_DATABASE_URL is set", () => {
      expect.fail(
        "REQUIRE_TEST_DATABASE=1 but TEST_DATABASE_URL is not set: the database test would be skipped",
      );
    });
  });
}

run("stock under real concurrency", () => {
  const pool = new pg.Pool({ connectionString: url, max: 30 });
  const user = randomUUID();
  const variantId = randomUUID();
  const productId = randomUUID();
  const ops = createStockOps(pgInventoryRepo);
  let shop = "";

  /** One transaction on its own connection, as the API or job role, with the shop context set (what createTxRunner does). */
  async function inTx<T>(
    role: "app_api" | "app_worker",
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(`set local role ${role}`);
      await client.query(
        "select set_config('app.user_id', $1, true), set_config('app.shop_id', $2, true), set_config('app.actor_type', $3, true)",
        [user, shop, role === "app_api" ? "user" : "system"],
      );
      const out = await fn(client);
      await client.query("commit");
      return out;
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** One transaction as the table owner with a signed-in person in the context (for the seed rows). */
  async function asUser(fn: (db: pg.PoolClient) => Promise<void>): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(
        "select set_config('app.user_id', $1, true), set_config('app.shop_id', $2, true), set_config('app.actor_type', 'user', true)",
        [user, shop],
      );
      await fn(client);
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    await pool.query(
      "insert into auth.users (id, aud, role, email) values ($1, 'authenticated', 'authenticated', $2)",
      [user, `${user}@example.test`],
    );
    await pool.query("insert into public.profiles (user_id) values ($1)", [user]);
    // Same way as the SQL tests: the shop is created by the API role for this person.
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role app_api");
      await client.query("select set_config('app.user_id', $1, true)", [user]);
      const { rows } = await client.query<{ id: string }>(
        "select private.create_shop($1, 'Concurrency', $2, 'PK', 'ur', 'PKR', 'Asia/Karachi') as id",
        [user, `conc-${user.slice(0, 8)}`],
      );
      shop = rows[0]?.id as string;
      await client.query("commit");
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    if (shop) await pool.query("delete from public.shops where id = $1", [shop]);
    await pool.query("delete from auth.users where id = $1", [user]);
    await pool.end();
  });

  it("20 orders race for 5 units: exactly 5 win, 15 are told 'short', and nothing is lost", async () => {
    // The seed rows go in as a signed-in person (app.actor_type 'user'): products, variants and levels refuse any other actor.
    await asUser(async (db) => {
      await db.query(
        "insert into public.products (id, shop_id, name) values ($1, $2, 'Race item')",
        [productId, shop],
      );
      await db.query(
        "insert into public.product_variants (id, shop_id, product_id, name, price_minor) values ($1, $2, $3, 'One', 1000)",
        [variantId, shop, productId],
      );
      await db.query(
        "insert into public.inventory_levels (shop_id, variant_id, on_hand) values ($1, $2, 5)",
        [shop, variantId],
      );
      await db.query(
        "insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key) values ($1, $2, 'restock', 5, 5, 0, 'user', $3)",
        [shop, variantId, `seed:${variantId}`],
      );
    });
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        inTx("app_api", (q) =>
          ops.reserve(q, shop, {
            orderId: randomUUID(),
            lines: [{ variantId, quantity: 1 }],
            expiresAt: new Date(Date.now() - 1000),
            actor: { source: "system" },
          }),
        ),
      ),
    );
    const won = results.filter((r) => r.status === "fulfilled").length;
    const short = results.filter(
      (r) => r.status === "rejected" && r.reason instanceof StockShortError,
    ).length;
    expect(won).toBe(5);
    expect(short).toBe(15);
    const { rows } = await pool.query<{ on_hand: string; reserved: string }>(
      "select on_hand, reserved from public.inventory_levels where shop_id = $1 and variant_id = $2",
      [shop, variantId],
    );
    expect(Number(rows[0]?.on_hand)).toBe(5);
    expect(Number(rows[0]?.reserved)).toBe(5);
    expect(await inTx("app_api", (q) => ops.findDrift(q, shop))).toEqual([]);
  });

  it("four workers expire the same 5 holds at once: each hold ends once, reserved returns to 0", async () => {
    const batches = await Promise.all(
      Array.from({ length: 4 }, () =>
        inTx("app_worker", (q) => ops.expireDue(q, shop, { now: new Date(), limit: 100 })),
      ),
    );
    expect(batches.flat()).toHaveLength(5);
    const { rows } = await pool.query<{ reserved: string }>(
      "select reserved from public.inventory_levels where shop_id = $1 and variant_id = $2",
      [shop, variantId],
    );
    expect(Number(rows[0]?.reserved)).toBe(0);
    expect(await inTx("app_api", (q) => ops.findDrift(q, shop))).toEqual([]);
  });

  it("the same order released and committed at the same moment: only one of them wins", async () => {
    const order = randomUUID();
    await inTx("app_api", (q) =>
      ops.reserve(q, shop, {
        orderId: order,
        lines: [{ variantId, quantity: 2 }],
        expiresAt: null,
        actor: { source: "system" },
      }),
    );
    const [a, b] = await Promise.all([
      inTx("app_api", (q) =>
        ops.release(q, shop, { orderId: order, reason: "cancel", actor: { source: "system" } }),
      ),
      inTx("app_api", (q) => ops.commit(q, shop, { orderId: order, actor: { source: "system" } })),
    ]);
    expect(a.length + b.length).toBe(1);
    const { rows } = await pool.query<{ on_hand: string; reserved: string }>(
      "select on_hand, reserved from public.inventory_levels where shop_id = $1 and variant_id = $2",
      [shop, variantId],
    );
    expect(Number(rows[0]?.reserved)).toBe(0);
    expect([3, 5]).toContain(Number(rows[0]?.on_hand)); // sold (5 - 2) or given back (5), never both, never neither
    expect(await inTx("app_api", (q) => ops.findDrift(q, shop))).toEqual([]);
  });
});
