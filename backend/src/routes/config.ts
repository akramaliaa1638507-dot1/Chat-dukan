import { Router } from "express";
import { countriesResponseSchema } from "@chatdukan/shared";
import type { Config } from "../config.js";
import { listCountries } from "../countries.js";

export function configRouter(config: Config): Router {
  const router = Router();
  // Public registry data. No shop data, so no auth and no tenant.
  router.get("/countries", (_req, res) => {
    res.json(countriesResponseSchema.parse(listCountries(config)));
  });
  return router;
}
