import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import { HttpError, toProblem } from "../problem.js";

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, "not_found", "Not found"));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    const known = err instanceof HttpError;
    const bodyError = known ? null : fromBodyParser(err);
    const httpError = known
      ? err
      : (bodyError ?? new HttpError(500, "internal_error", "Internal error"));
    if (!known && !bodyError) {
      logger.error({ err, request_id: req.requestId }, "unhandled error");
    }
    res
      .set(httpError.headers)
      .status(httpError.status)
      .type("application/problem+json")
      .json(toProblem(httpError, req.requestId));
  };
}

/** express.json() failures are the caller's fault (400 or 413), not a server error. */
function fromBodyParser(err: unknown): HttpError | null {
  if (typeof err !== "object" || err === null) return null;
  const type = "type" in err ? err.type : undefined;
  if (type === "entity.parse.failed") return new HttpError(400, "invalid_json", "Invalid JSON");
  if (type === "entity.too.large")
    return new HttpError(413, "payload_too_large", "Payload too large");
  return null;
}
