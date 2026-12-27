import { minorToMajorText } from "@chatdukan/shared";

/** Phase 201, pure: the order sheet. No customer name, phone or address. */
export const SHEET_TAB = "Orders";
export const SHEET_MAX_ORDERS = 1000;
export const SHEET_HEADER = ["Order", "Date", "Status", "Items", "Total", "Currency"] as const;

export interface SheetOrder {
  orderNumber: number;
  createdAt: Date;
  status: string;
  items: string;
  totalMinor: number;
  currency: string;
}

function localTime(date: Date, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date).replace(",", "");
  try {
    return format(timeZone);
  } catch {
    return `${format("UTC")} UTC`;
  }
}

/** Always the same size: unused rows are written empty, so one call replaces what was there. */
export function buildSheetValues(orders: readonly SheetOrder[], timeZone: string): (string | number)[][] {
  const rows: (string | number)[][] = [[...SHEET_HEADER]];
  for (const o of orders.slice(0, SHEET_MAX_ORDERS)) {
    rows.push([o.orderNumber, localTime(o.createdAt, timeZone), o.status, o.items.slice(0, 2000), Number(minorToMajorText(o.totalMinor, o.currency)), o.currency]);
  }
  while (rows.length < SHEET_MAX_ORDERS + 1) rows.push(SHEET_HEADER.map(() => ""));
  return rows;
}
