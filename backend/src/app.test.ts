import request from "supertest";
import { describe, expect, it } from "vitest";
import { healthResponseSchema, problemSchema } from "@chatdukan/shared";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";

const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" });
const app = createApp(config, createLogger("silent"));

describe("health", () => {
  it("returns a body that matches the shared schema", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(healthResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it("sets security headers and no x-powered-by", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});

describe("errors", () => {
  it("returns problem+json with a request id for unknown routes", async () => {
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    const parsed = problemSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    expect(res.body.request_id).toBe(res.headers["x-request-id"]);
  });

  it("ignores a client-supplied request id", async () => {
    const res = await request(app).get("/health").set("X-Request-Id", "forged");
    expect(res.headers["x-request-id"]).not.toBe("forged");
  });
});

describe("cors", () => {
  it("lets the browser remember the preflight answer", async () => {
    const res = await request(app).options("/v1/me/security").set("Origin", config.WEB_ORIGIN).set("Access-Control-Request-Method", "GET");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-max-age"]).toBe("7200");
  });
});
