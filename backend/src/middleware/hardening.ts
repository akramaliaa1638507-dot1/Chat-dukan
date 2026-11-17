import type { RequestHandler } from "express";
import { HttpError } from "../problem.js";

/**
 * The API speaks JSON only (docs/03 section 7 item 2). A request WITH a body must say it is
 * application/json, otherwise 415. Requests without a body (GET, or an empty POST) are not affected.
 * Mounted on /v1 only: webhooks (phase 17) need raw bodies and their own content types.
 */
export const jsonOnly: RequestHandler = (req, _res, next) => {
  if (req.is("application/json") === false) {
    next(
      new HttpError(
        415,
        "unsupported_media_type",
        "Unsupported media type",
        "Send application/json",
      ),
    );
    return;
  }
  next();
};

/** API answers can hold personal and business data: no browser or proxy may keep a copy. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
};
