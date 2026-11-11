import { Router } from "express";
import { healthResponseSchema } from "@chatdukan/shared";
import { APP_VERSION } from "../config.js";

export function healthRouter(): Router {
  const router = Router();
  // Infrastructure route, outside /v1, no auth. Phase 2 has no database yet, so no DB check.
  router.get("/health", (_req, res) => {
    const body = healthResponseSchema.parse({
      status: "ok",
      service: "backend",
      version: APP_VERSION,
      time: new Date().toISOString(),
    });
    res.json(body);
  });
  return router;
}
