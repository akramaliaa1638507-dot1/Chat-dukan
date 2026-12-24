import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakeNotifications } from "../../test-support/fake-notifications.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { createNotificationsService } from "./service.js";
import type { NotificationsService } from "./service.js";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let env: FakePrivacyEnv;
let repo: FakeNotifications;
let svc: NotificationsService;

beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeNotifications(env);
  svc = createNotificationsService({ tx: env.tx, repo });
});

describe("list and unread count", () => {
  it("lists this shop's notifications, newest first, and never another shop's", async () => {
    repo.seed(SHOP, { at: "2026-11-10T10:00:00.000Z" });
    const newest = repo.seed(SHOP, { at: "2026-11-12T10:00:00.000Z" });
    repo.seed(SHOP_B, { at: "2026-11-13T10:00:00.000Z" });
    const out = await svc.list(USER, { id: SHOP }, 30);
    expect(out.notifications).toHaveLength(2);
    expect(out.notifications[0]?.id).toBe(newest.id);
  });

  it("counts everything after the membership began as unread when the member never marked", async () => {
    repo.memberSince = "2026-11-11T00:00:00.000Z";
    repo.seed(SHOP, { at: "2026-11-10T10:00:00.000Z" }); // before they joined
    repo.seed(SHOP, { at: "2026-11-12T10:00:00.000Z" });
    const out = await svc.list(USER, { id: SHOP }, 30);
    expect(out.unread_count).toBe(1);
    expect(out.notifications.map((n) => n.read)).toEqual([false, true]);
  });

  it("mark all read sets the caller's mark and the count becomes 0 until something newer comes", async () => {
    repo.memberSince = "2026-11-01T00:00:00.000Z";
    repo.seed(SHOP, { at: "2026-11-12T10:00:00.000Z" });
    repo.now = () => "2026-11-15T00:00:00.000Z";
    expect(await svc.markAllRead(USER, { id: SHOP })).toEqual({ unread_count: 0 });
    expect((await svc.list(USER, { id: SHOP }, 30)).unread_count).toBe(0);
    repo.seed(SHOP, { at: "2026-11-16T10:00:00.000Z" });
    expect((await svc.list(USER, { id: SHOP }, 30)).unread_count).toBe(1);
  });

  it("the mark of one member does not change another member's count", async () => {
    repo.seed(SHOP, { at: "2026-11-12T10:00:00.000Z" });
    repo.now = () => "2026-11-15T00:00:00.000Z";
    await svc.markAllRead(USER, { id: SHOP });
    expect((await svc.list(OTHER, { id: SHOP }, 30)).unread_count).toBe(1);
  });

  it("respects the limit", async () => {
    for (let i = 0; i < 5; i++) repo.seed(SHOP, { at: `2026-11-1${i}T10:00:00.000Z` });
    expect((await svc.list(USER, { id: SHOP }, 2)).notifications).toHaveLength(2);
  });

  it("in app off shows 0 unread but still lists", async () => {
    repo.seed(SHOP, { at: "2026-11-12T10:00:00.000Z" });
    await svc.updatePreferences(USER, { id: SHOP }, { in_app: false });
    const out = await svc.list(USER, { id: SHOP }, 30);
    expect(out.unread_count).toBe(0);
    expect(out.notifications).toHaveLength(1);
  });
});

describe("preferences", () => {
  it("starts with everything on", async () => {
    expect(await svc.preferences(USER, { id: SHOP })).toEqual({
      in_app: true,
      email: true,
      push: true,
    });
  });

  it("changes only the switches that were sent, for the caller only, and per shop", async () => {
    expect(await svc.updatePreferences(USER, { id: SHOP }, { email: false })).toEqual({
      in_app: true,
      email: false,
      push: true,
    });
    expect(await svc.preferences(OTHER, { id: SHOP })).toEqual({
      in_app: true,
      email: true,
      push: true,
    });
    expect(await svc.preferences(USER, { id: SHOP_B })).toEqual({
      in_app: true,
      email: true,
      push: true,
    });
  });
});

describe("push tokens (phase 23-3)", () => {
  const TOKEN = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";

  it("saves and removes a token for the caller, safe to repeat", async () => {
    expect(await svc.registerPushToken(USER, { id: SHOP }, { token: TOKEN })).toEqual({ ok: true });
    await svc.registerPushToken(USER, { id: SHOP }, { token: TOKEN });
    expect(repo.tokens.size).toBe(1);
    expect(await svc.removePushToken(USER, { id: SHOP }, { token: TOKEN })).toEqual({ ok: true });
    expect(repo.tokens.size).toBe(0);
  });

  it("keeps one member's token apart from another's and from another shop's", async () => {
    await svc.registerPushToken(USER, { id: SHOP }, { token: TOKEN });
    await svc.registerPushToken(OTHER, { id: SHOP }, { token: TOKEN });
    await svc.registerPushToken(USER, { id: SHOP_B }, { token: TOKEN });
    expect(repo.tokens.size).toBe(3);
    await svc.removePushToken(USER, { id: SHOP }, { token: TOKEN });
    expect(repo.tokens.size).toBe(2);
  });
});

describe("a caller who is not an active member", () => {
  it("is refused with 403", async () => {
    repo.membershipOf = () => Promise.resolve(null);
    for (const call of [
      () => svc.list(USER, { id: SHOP }, 30),
      () => svc.markAllRead(USER, { id: SHOP }),
      () => svc.preferences(USER, { id: SHOP }),
      () => svc.updatePreferences(USER, { id: SHOP }, { push: false }),
      () =>
        svc.registerPushToken(
          USER,
          { id: SHOP },
          { token: "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]" },
        ),
      () =>
        svc.removePushToken(
          USER,
          { id: SHOP },
          { token: "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]" },
        ),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(403);
    }
  });
});
