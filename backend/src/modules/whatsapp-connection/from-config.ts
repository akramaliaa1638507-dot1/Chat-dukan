import type { Config } from "../../config.js";
import { createGraphClient } from "./graph.js";
import type { GraphClient } from "./graph.js";
import type { SignupSettings } from "./service.js";

/**
 * The Meta app settings of this deployment, or null when anything is missing (the connect screen then says "not set up" and the worker
 * registers no sender, so queued WhatsApp replies wait). The app secret is the first value of WEBHOOK_SECRET_WHATSAPP (a second value after
 * a comma is the previous secret during a rotation). Used by the API and by the worker, so both read the same variables the same way.
 */
export function metaFromConfig(
  config: Config,
  env: Readonly<Record<string, string | undefined>>,
): { signup: SignupSettings; graph: GraphClient } | null {
  const appSecret = (env["WEBHOOK_SECRET_WHATSAPP"] ?? "").split(",")[0]?.trim() ?? "";
  if (
    !config.META_APP_ID ||
    !config.META_EMBEDDED_SIGNUP_CONFIG_ID ||
    !config.META_GRAPH_VERSION ||
    !appSecret
  )
    return null;
  const signup: SignupSettings = {
    appId: config.META_APP_ID,
    configId: config.META_EMBEDDED_SIGNUP_CONFIG_ID,
    graphVersion: config.META_GRAPH_VERSION,
  };
  return {
    signup,
    graph: createGraphClient({ appId: signup.appId, appSecret, version: signup.graphVersion }),
  };
}
