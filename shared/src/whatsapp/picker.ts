import type { Checked } from "../inbox/form.js";
import type {
  SendWhatsAppTemplateRequest,
  WhatsAppTemplate,
} from "../schemas/whatsapp-templates.js";
import { TEMPLATE_VALUE_MAX } from "./template.js";
import { whatsAppWindow } from "./window.js";

/**
 * The template picker of the inbox (phase 22E), shared by web and mobile. A template is offered when the conversation is on WhatsApp
 * and the 24 hour window is closed: then a free-form text would fail at the worker (`window_closed`), only an approved template is allowed.
 * The server checks everything again (approved, same number, right number of values); nothing here is a rule it relies on.
 */
export function needsTemplate(
  channelKey: string,
  lastInboundAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return channelKey === "whatsapp" && !whatsAppWindow(lastInboundAt, now).open;
}

/** The values as typed, one per placeholder, to the request body. `field` is `param_<index>` for a wrong value, `template` when none is chosen. */
export function templateToRequest(
  template: Pick<WhatsAppTemplate, "id" | "variables"> | null,
  values: readonly string[],
  idempotencyKey: string,
): Checked<SendWhatsAppTemplateRequest> {
  if (!template) return { ok: false, field: "template" };
  const trimmed: string[] = [];
  for (let i = 0; i < template.variables; i += 1) {
    const v = (values[i] ?? "").trim();
    if (v.length === 0 || v.length > TEMPLATE_VALUE_MAX) return { ok: false, field: `param_${i}` };
    trimmed.push(v);
  }
  return {
    ok: true,
    value: { template_id: template.id, params: trimmed, idempotency_key: idempotencyKey },
  };
}
