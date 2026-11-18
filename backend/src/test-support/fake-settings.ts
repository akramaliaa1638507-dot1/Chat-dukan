import type { Queryable } from "../db/pool.js";
import { CurrencyLockedError, ShopNotActiveError } from "../modules/settings/repo.js";
import type {
  BasicsChange,
  SettingsRepo,
  StoredLanguages,
  StoredSettings,
} from "../modules/settings/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

/**
 * In-memory settings storage for tests. State lives in FakePrivacyEnv.state (rolled back with the transaction).
 * Mimics private.update_shop_basics: the currency only changes while the shop is in onboarding.
 */
export class FakeSettingsRepo implements SettingsRepo {
  constructor(private readonly env: FakePrivacyEnv) {}

  private get settings(): Record<string, StoredSettings> {
    return (this.env.state["settings"] ??= {}) as Record<string, StoredSettings>;
  }
  private get languages(): Record<string, StoredLanguages> {
    return (this.env.state["languages"] ??= {}) as Record<string, StoredLanguages>;
  }
  /** What the database would hold in shops (name, timezone, language, currency), and the status the test sets. */
  get basics(): Record<string, { status: string } & BasicsChange> {
    return (this.env.state["basics"] ??= {}) as Record<string, { status: string } & BasicsChange>;
  }

  load(
    _q: Queryable,
    shopId: string,
  ): Promise<{ settings: StoredSettings | null; languages: StoredLanguages | null }> {
    return Promise.resolve({
      settings: structuredClone(this.settings[shopId] ?? null),
      languages: structuredClone(this.languages[shopId] ?? null),
    });
  }

  upsertSettings(_q: Queryable, shopId: string, _userId: string, s: StoredSettings): Promise<void> {
    this.settings[shopId] = structuredClone(s);
    return Promise.resolve();
  }

  replaceLanguages(_q: Queryable, shopId: string, l: StoredLanguages): Promise<void> {
    this.languages[shopId] = structuredClone(l);
    return Promise.resolve();
  }

  updateBasics(_q: Queryable, shopId: string, change: BasicsChange): Promise<void> {
    const shop = (this.basics[shopId] ??= { status: "active" });
    if (shop.status !== "onboarding" && shop.status !== "active")
      return Promise.reject(new ShopNotActiveError());
    if (change.currency !== undefined && shop.status !== "onboarding")
      return Promise.reject(new CurrencyLockedError());
    Object.assign(shop, change);
    return Promise.resolve();
  }
}
