import type { ProposalStatus } from "@chatdukan/shared";
import type { Queryable } from "../db/pool.js";
import type {
  DecidedStatus,
  ProposalApiRepo,
  ProposalRow,
} from "../modules/ai/proposals/api-repo.js";

interface Item extends ProposalRow {
  shopId: string;
}

let n = 0;
const uuid = (): string => `00000000-0000-4000-a000-${String(++n).padStart(12, "0")}`;
const HOUR = 3600 * 1000;

/**
 * In-memory stand-in for `ai_action_proposals`, tests only. It mimics what the database does for the API: every statement is pinned to the shop,
 * a decision only moves a `proposed` row (otherwise nothing is written) and sets who and when. It does NOT test the SQL, the trigger (person,
 * `ai.approve`, expiry) or the row security (supabase/tests/ai_action_proposals.sql does).
 */
export class FakeProposalApiRepo implements ProposalApiRepo {
  items: Item[] = [];
  now = (): number => Date.now();

  seed(shopId: string, over: Partial<ProposalRow> & { expiresInMs?: number } = {}): string {
    const id = over.id ?? uuid();
    const t = this.now();
    const expiresAt = new Date(t + (over.expiresInMs ?? 24 * HOUR)).toISOString();
    this.items.push({
      id,
      tool_key: "shop.apply_discount",
      summary: "Give 10 percent off product 55555555-5555-4555-8555-555555555555",
      status: "proposed",
      status_reason: null,
      input: { product_id: "55555555-5555-4555-8555-555555555555", percent: 10 },
      agent_id: uuid(),
      run_id: uuid(),
      evidence_count: 0,
      decided_by: null,
      decided_at: null,
      executed_at: null,
      created_at: new Date(t - 1000 * this.items.length).toISOString(),
      expires_at: expiresAt,
      expired: false,
      ...over,
      shopId,
    });
    return id;
  }
  private out = (i: Item): ProposalRow => {
    const { shopId: _shop, ...r } = i;
    return {
      ...r,
      expired: r.status === "proposed" && new Date(r.expires_at as string).getTime() <= this.now(),
    };
  };

  list(_q: Queryable, shopId: string, status?: ProposalStatus) {
    return Promise.resolve(
      this.items
        .filter((i) => i.shopId === shopId && (status === undefined || i.status === status))
        .map(this.out),
    );
  }
  get(_q: Queryable, shopId: string, id: string) {
    const i = this.items.find((x) => x.id === id && x.shopId === shopId);
    return Promise.resolve(i ? this.out(i) : null);
  }
  decide(_q: Queryable, shopId: string, id: string, status: DecidedStatus, userId: string) {
    const i = this.items.find((x) => x.id === id && x.shopId === shopId);
    if (!i || i.status !== "proposed") return Promise.resolve(null);
    i.status = status;
    i.decided_by = userId;
    i.decided_at = new Date(this.now()).toISOString();
    return Promise.resolve(this.out(i));
  }
}
