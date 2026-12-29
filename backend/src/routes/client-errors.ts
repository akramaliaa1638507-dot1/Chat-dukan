import { Router } from "express";
import type { RequestHandler } from "express";
import type { Logger } from "pino";
import { clientErrorSchema, screenLabel } from "@chatdukan/shared";
import type { ErrorReporter } from "../observability/error-reporter.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/client-errors (phase 257). Signed-in people only. Nothing is stored in the database. */
export function clientErrorsRouter(reporter: ErrorReporter | null, logger: Logger, limits: { settings: RequestHandler }): Router {
  const router = Router();
  router.post("/report", limits.settings, async (req, res) => {
    const parsed = clientErrorSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
    const r = parsed.data;
    logger.warn({ platform: r.platform, name: r.name, screen: screenLabel(r.screen), request_id: req.requestId }, "app error");
    // Waited for (2 seconds at most) for the same reason as server errors.
    await reporter?.captureClient(r, req.requestId);
    res.status(202).json({ accepted: true });
  });
  return router;
}
