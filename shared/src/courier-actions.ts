import type { CourierJob } from "./courier.js";

export type CourierAction = "cash" | "retry" | "cancel" | "cancelChecked";

/** The buttons of one courier job (phase 175). The same rules as the API service, so no button leads to a refusal. */
export function courierJobActions(job: Pick<CourierJob, "status" | "booking_unknown" | "courier_delivered" | "cash_due">): CourierAction[] {
  switch (job.status) {
    case "held":
      // A booking may exist at the courier: never "try again", and cancel only after a check there.
      return job.booking_unknown ? ["cancelChecked"] : ["retry", "cancel"];
    case "queued":
      return ["cancel"];
    case "booked":
      if (!job.courier_delivered) return ["cancel"];
      return job.cash_due ? ["cash"] : [];
    default:
      return [];
  }
}

/** A job that still stands for its delivery: no second booking may be started. */
export const isLiveCourierJob = (status: CourierJob["status"]): boolean => status === "queued" || status === "booking" || status === "booked" || status === "held";

/** Whether "Book courier" is offered on a delivery. A courier booked by hand (`manual_courier`) is never booked from here. */
export const canBookCourier = (d: { method: string; status: string; courier_key: string | null }): boolean =>
  d.method === "courier" && d.status === "requested" && d.courier_key !== "manual_courier";
