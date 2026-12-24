import { Router } from "express";
import { countriesResponseSchema } from "@chatdukan/shared";
import type { Config } from "../config.js";
import { listCountries, type CountryFlags } from "../countries.js";

export function configRouter(config: Config, flags?: CountryFlags): Router {
  const router = Router();
  // Public registry data. No shop data, so no auth and no tenant.
  router.get("/countries", async (_req, res) => {
    res.json(countriesResponseSchema.parse(await listCountries(config, flags)));
  });
  return router;
}
