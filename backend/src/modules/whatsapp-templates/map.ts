export type WhatsAppTemplateStatus = "pending" | "approved" | "rejected" | "paused" | "disabled";

/** Meta's status word to ours. A word we do not know stays `pending` (never `approved`: an unknown state must not allow sending). */
export function templateStatusFromMeta(word: string): WhatsAppTemplateStatus {
  switch (word.toUpperCase()) {
    case "APPROVED":
      return "approved";
    case "REJECTED":
      return "rejected";
    case "PAUSED":
      return "paused";
    case "DISABLED":
      return "disabled";
    default:
      return "pending";
  }
}
