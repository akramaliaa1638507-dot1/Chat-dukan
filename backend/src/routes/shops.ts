import { Router } from "express";
import type { RequestHandler } from "express";
import {
  createShopRequestSchema,
  getCountry,
  getMerchantDefaults,
  shopMembershipSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { Config } from "../config.js";
import { isCountryEnabledNow, type CountryFlags } from "../countries.js";
import { getShop, requireShop } from "../identity/middleware.js";
import { makeSlug } from "../identity/slug.js";
import { SlugTakenError } from "../identity/store.js";
import type { IdentityStore } from "../identity/store.js";
import { HttpError } from "../problem.js";

export function shopsRouter(
  store: IdentityStore,
  config: Config,
  limits: { shop: RequestHandler; createShop: RequestHandler },
  flags?: CountryFlags,
): Router {
  const router = Router();

  // Create a shop. The caller becomes its owner. Everything that depends on the country comes from
  // the server's country pack, never from client values (brief 3.1).
  router.post("/", limits.createShop, async (req, res) => {
    const parsed = createShopRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(
        422,
        "validation_error",
        "Validation failed",
        undefined,
        {},
        parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      );
    }
    const body = parsed.data;

    // Optional. One key per form: a double tap or a retry returns the shop the first request created (brief item 23).
    const rawKey = req.header("Idempotency-Key");
    if (
      rawKey !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawKey)
    ) {
      throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, [
        { path: "Idempotency-Key", message: "must be a UUID" },
      ]);
    }

    if (!(await isCountryEnabledNow(config, body.business_country, flags))) {
      throw new HttpError(422, "country_not_enabled", "Country is not enabled");
    }
    const country = getCountry(body.business_country);
    const defaults = getMerchantDefaults(body.business_country);
    if (!country || !defaults)
      throw new HttpError(422, "country_not_enabled", "Country is not enabled");

    const language = body.default_language ?? defaults.language;
    if (!country.languages.includes(language)) {
      throw new HttpError(422, "invalid_language", "Language is not available for this country");
    }
    const timezone = body.timezone ?? defaults.timezone;
    if (timezone === null) throw new HttpError(422, "timezone_required", "Time zone is required");
    if (!country.timezones.includes(timezone)) {
      throw new HttpError(422, "invalid_timezone", "Time zone is not valid for this country");
    }

    const userId = getAuth(req).userId;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const created = await store.createShop(
          userId,
          {
            name: body.name,
            slug: makeSlug(body.name),
            businessCountry: body.business_country,
            defaultLanguage: language,
            defaultCurrency: defaults.currency,
            timezone,
          },
          rawKey,
        );
        res.status(201).json(shopMembershipSchema.parse(created));
        return;
      } catch (err) {
        if (!(err instanceof SlugTakenError)) throw err;
      }
    }
    throw new HttpError(409, "conflict", "Could not create a unique shop address, try again");
  });

  // One shop. 404 for a shop the caller does not belong to, 403 without shop.read.
  router.get("/:shopId", requireShop(store, "shop.read"), limits.shop, async (req, res) => {
    const membership = getShop(req);
    const shop = await store.getShopInScope(getAuth(req).userId, membership.id);
    if (!shop) throw new HttpError(404, "not_found", "Not found");
    res.json(
      shopMembershipSchema.parse({
        ...shop,
        role_key: membership.role_key,
        permissions: membership.permissions,
      }),
    );
  });

  return router;
}
