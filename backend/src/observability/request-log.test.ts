import { describe, expect, it } from "vitest";
import { routeLabel } from "./request-log.js";

const label = (originalUrl: string, matched = true) => routeLabel({ originalUrl, route: matched ? {} : undefined });

describe("routeLabel", () => {
  it("hides ids, slugs, tokens and the query", () => {
    expect(label("/v1/shops/0b9f5a10-1111-4222-8333-944455556666/orders?phone=123")).toEqual("/v1/shops/:x/orders");
    expect(label("/v1/public/catalog/ali-store")).toEqual("/v1/public/catalog/:x");
    expect(label("/webhooks/telegram/123456789")).toEqual("/webhooks/telegram/:x");
  });
  it("does not keep a path that matched nothing", () => {
    expect(label("/anything/a-person", false)).toEqual("unmatched");
  });
});
