import type { Logger } from "pino";
import { APP_VERSION, type Config } from "../config.js";
import { createErrorReporter, type ErrorReporter } from "./error-reporter.js";

/** Builds the reporter from the settings and reports a crash before the process ends. */
export function startErrorReporting(config: Config, logger: Logger): ErrorReporter | null {
  if (!config.SENTRY_DSN) return null;
  const reporter = createErrorReporter({
    dsn: config.SENTRY_DSN,
    environment: config.NODE_ENV,
    release: APP_VERSION,
    onFail: (reason) => logger.warn({ reason }, "an error could not be sent to Sentry"),
  });
  if (!reporter) {
    logger.warn("SENTRY_DSN is not valid: errors are only logged");
    return null;
  }
  // Also catches unhandled promise rejections (Node raises them as uncaught exceptions).
  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "crash");
    void reporter.capture(err, { source: "crash" }).finally(() => process.exit(1));
  });
  return reporter;
}
