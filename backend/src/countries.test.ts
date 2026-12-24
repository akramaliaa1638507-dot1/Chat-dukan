import request from "supertest";
import { describe, expect, it } from "vitest";
import { countriesResponseSchema } from "@chatdukan/shared";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

function appWith(env: Record<string, string>) {
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", ...env });
  return createApp(config, createLogger("silent"));
}

describe("GET /v1/config/countries", () => {
  it("returns all ten countries and enables only Pakistan by default", async () => {
    const res = await request(appWith({})).get("/v1/config/countries");
    expect(res.status).toBe(200);
    const body = countriesResponseSchema.parse(res.body);
    expect(body.countries).toHaveLength(10);
    expect(body.countries.filter((c) => c.enabled).map((c) => c.code)).toEqual(["PK"]);
  });

  it("enabling is a server setting, not a client choice", async () => {
    const app = appWith({ ENABLED_COUNTRIES: "PK, ae" });
    const res = await request(app).get("/v1/config/countries?enabled=all");
    const body = countriesResponseSchema.parse(res.body);
    expect(
      body.countries
        .filter((c) => c.enabled)
        .map((c) => c.code)
        .sort(),
    ).toEqual(["AE", "PK"]);
  });

  it("refuses to start with an unknown country code", () => {
    expect(() => loadConfig({ ENABLED_COUNTRIES: "PK,ZZ" })).toThrow();
    expect(() => loadConfig({ ENABLED_COUNTRIES: "" })).toThrow();
  });
});
