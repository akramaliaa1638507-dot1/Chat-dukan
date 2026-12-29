import type { Request, RequestHandler } from "express";
import type { Logger } from "pino";

/**
 * The path with everything that could name a person, a shop or a secret replaced. Only plain lower case words stay.
 * A path that matched no route is the caller's own text, so it is not kept at all.
 */
export function routeLabel(req: Pick<Request, "originalUrl" | "route">): string {
  if (!req.route) return "unmatched";
  const parts = (req.originalUrl.split("?")[0] ?? "").split("/");
  return parts
    .map((p, i) => {
      if (p === "") return p;
      // The public pages carry the shop's address or a visitor's token right after these words.
      const afterPublic = parts[i - 2] === "public";
      return !afterPublic && /^(v1|[a-z]+(?:[-_][a-z]+)*)$/.test(p) && p.length <= 30 ? p : ":x";
    })
    .join("/");
}

/** Phase 256: one line per finished request. No query, no body, no headers, no ids of shops or customers. */
export function requestLog(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const started = Date.now();
    res.on("finish", () => {
      if (req.originalUrl.startsWith("/health")) return;
      const line = { request_id: req.requestId, method: req.method, route: routeLabel(req), status: res.statusCode, ms: Date.now() - started };
      if (res.statusCode >= 500) logger.error(line, "request");
      else logger.info(line, "request");
    });
    next();
  };
}
