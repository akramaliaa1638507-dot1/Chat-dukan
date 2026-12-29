import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import type { ErrorReporter } from "../observability/error-reporter.js";
import { routeLabel } from "../observability/request-log.js";
import { HttpError, toProblem } from "../problem.js";

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, "not_found", "Not found"));
};

export function errorHandler(logger: Logger, reporter: ErrorReporter | null = null): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    const known = err instanceof HttpError;
    const bodyError = known ? null : fromBodyParser(err);
    const httpError = known ? err : (bodyError ?? new HttpError(500, "internal_error", "Internal error"));
    if (!known && !bodyError) {
      logger.error({ err, request_id: req.requestId }, "unhandled error");
    }
    const send = (): void => {
      res
        .set(httpError.headers)
        .status(httpError.status)
        .type("application/problem+json")
        .json(toProblem(httpError, req.requestId));
    };
    // Waited for (2 seconds at most): a serverless host may stop the process right after the answer.
    if (!known && !bodyError && reporter) {
      void reporter.capture(err, { source: "api", method: req.method, route: routeLabel(req), request_id: req.requestId }).finally(send);
    } else send();
  };
}

/** express.json() failures are the caller's fault (400 or 413), not a server error. */
function fromBodyParser(err: unknown): HttpError | null {
  if (typeof err !== "object" || err === null) return null;
  const type = "type" in err ? err.type : undefined;
  if (type === "entity.parse.failed") return new HttpError(400, "invalid_json", "Invalid JSON");
  if (type === "entity.too.large") return new HttpError(413, "payload_too_large", "Payload too large");
  return null;
}
