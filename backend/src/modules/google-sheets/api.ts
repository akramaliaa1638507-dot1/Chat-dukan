import { GoogleError } from "./client.js";
import { SHEET_HEADER, SHEET_MAX_ORDERS, SHEET_TAB } from "./rows.js";

/** Phase 201: the three calls of writing the sheet. Fixed Google hosts. */
export class SheetError extends Error {
  constructor(readonly kind: "missing" | "refused" | "changed" | "unavailable") {
    super(`google sheet ${kind}`);
  }
}

export interface GoogleSheetsApi {
  /** Throws GoogleError("rejected") only when the refresh token is dead. */
  accessToken(input: { clientId: string; clientSecret: string; refreshToken: string }): Promise<string>;
  createSheet(accessToken: string): Promise<string>;
  writeRows(accessToken: string, spreadsheetId: string, values: (string | number)[][]): Promise<void>;
}

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";

export function createGoogleSheetsApi(fetchImpl: typeof fetch = fetch): GoogleSheetsApi {
  const send = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new SheetError("unavailable");
    }
  };
  const call = async (method: string, url: string, token: string, body: unknown): Promise<unknown> => {
    const res = await send(url, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return res.json().catch(() => null);
    if (res.status === 404) throw new SheetError("missing");
    if (res.status === 403) throw new SheetError("refused");
    if (res.status === 400) throw new SheetError("changed");
    throw new SheetError("unavailable");
  };

  return {
    async accessToken({ clientId, clientSecret, refreshToken }) {
      const res = await send("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }).toString(),
      });
      const body = (await res.json().catch(() => null)) as { access_token?: unknown; error?: unknown } | null;
      // A wrong client secret on our server must not mark every merchant as disconnected.
      if (body?.error === "invalid_grant") throw new GoogleError("rejected");
      if (!res.ok || typeof body?.access_token !== "string") throw new GoogleError("unavailable");
      return body.access_token;
    },
    async createSheet(token) {
      const body = (await call("POST", BASE, token, {
        properties: { title: "ChatDukan orders" },
        sheets: [{ properties: { title: SHEET_TAB, gridProperties: { rowCount: SHEET_MAX_ORDERS + 1, columnCount: SHEET_HEADER.length, frozenRowCount: 1 } } }],
      })) as { spreadsheetId?: unknown } | null;
      if (typeof body?.spreadsheetId !== "string" || !/^[A-Za-z0-9_-]{10,200}$/.test(body.spreadsheetId)) throw new SheetError("unavailable");
      return body.spreadsheetId;
    },
    async writeRows(token, spreadsheetId, values) {
      // RAW: a product name that starts with "=" stays text and is never run as a formula.
      const range = `${SHEET_TAB}!A1:F${SHEET_MAX_ORDERS + 1}`;
      await call("PUT", `${BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, token, { values });
    },
  };
}
