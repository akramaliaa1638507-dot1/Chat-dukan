/** Test data shaped like the WhatsApp Cloud API webhook body (see payload.ts). Not used by production code. */
export const PHONE_ID = "106540352242922";
export const SENDER = "923001234567";

export function waBody(
  messages: unknown[],
  opts: { phoneId?: string; contacts?: unknown[]; statuses?: unknown[] } = {},
): Record<string, unknown> {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "102290129340398",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "15550783881",
                phone_number_id: opts.phoneId ?? PHONE_ID,
              },
              contacts: opts.contacts ?? [{ profile: { name: "Ayesha" }, wa_id: SENDER }],
              ...(messages.length > 0 ? { messages } : {}),
              ...(opts.statuses ? { statuses: opts.statuses } : {}),
            },
          },
        ],
      },
    ],
  };
}

export const textMsg = (id: string, body: string, from = SENDER) => ({
  from,
  id,
  timestamp: "1768472100",
  type: "text",
  text: { body },
});
