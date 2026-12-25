import { BookingRefused } from "./booking-port.js";
import type { BookingAdapter } from "./booking-port.js";
import type { CourierCapability, ShipmentStatus } from "./adapter.js";

/** A pretend courier for tests only. It is never registered in `courierRegistry`. */
type FakeBookStep = "ok" | "busy" | "refuse" | "timeout_booked" | "timeout_lost" | "bad_answer" | "hang";

export function fakeCourier(options: { lookup?: boolean; idempotent?: boolean; lookupFails?: boolean } = {}) {
  const booked = new Map<string, string>();
  const calls: string[] = [];
  const script: FakeBookStep[] = [];
  const capabilities = new Set<CourierCapability>(["create_shipment", "cancel"]);
  if (options.lookup !== false) capabilities.add("booking_lookup");
  if (options.idempotent) capabilities.add("idempotent_booking");
  const adapter: BookingAdapter = {
    key: "fake",
    capabilities,
    async createShipment(req) {
      calls.push(`book:${req.shipment_id}`);
      const step = script.shift() ?? "ok";
      if (step === "busy") throw new BookingRefused("busy", true);
      if (step === "refuse") throw new BookingRefused("not_serviceable", false);
      if (step === "timeout_lost") throw new Error("timeout");
      if (step === "hang") return new Promise<never>(() => undefined);
      if (step === "bad_answer") return { external_id: "", status: "requested" };
      const id = booked.get(req.shipment_id) ?? `FAKE-${booked.size + 1}`;
      booked.set(req.shipment_id, id);
      if (step === "timeout_booked") throw new Error("timeout");
      return { external_id: id, status: "requested" };
    },
    async cancelShipment() {
      return { status: "cancelled" as ShipmentStatus };
    },
    ...(options.lookup === false
      ? {}
      : {
          async findShipmentByReference(reference: string) {
            calls.push(`find:${reference}`);
            if (options.lookupFails) throw new Error("lookup down");
            const id = booked.get(reference);
            return id === undefined ? { found: false } : { found: true, external_id: id };
          },
        }),
  };
  return { adapter, script, calls, booked };
}
