import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * The visitor token of the website chat (phase 21). A visitor has no account, so the server hands out a signed token:
 *   v1.<visitor id>.<signature>   (the signature is an HMAC-SHA256 over the shop id and the visitor id)
 * It carries no personal data, is bound to ONE shop (a token of shop A is worthless on shop B), and needs no database row until the
 * visitor writes the first message. The visitor id becomes the channel's external id (channel `web_chat`). A visitor who loses the
 * token (cleared storage, another browser) simply becomes a new visitor. The secret is WEB_CHAT_TOKEN_SECRET; changing it signs
 * every visitor out, and their old conversations stay in the inbox.
 */
const VERSION = "v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function sign(secret: string, shopId: string, visitorId: string): string {
  return createHmac("sha256", secret)
    .update(`web_chat\u0000${shopId}\u0000${visitorId}`)
    .digest("base64url");
}

export function issueVisitorToken(
  secret: string,
  shopId: string,
  visitorId: string = randomUUID(),
): string {
  return `${VERSION}.${visitorId}.${sign(secret, shopId, visitorId)}`;
}

/** The visitor id when the token is genuine and made for this shop, otherwise null. Never throws on garbage. */
export function verifyVisitorToken(
  secret: string,
  shopId: string,
  token: string | undefined,
): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  const visitorId = parts[1] as string;
  const given = Buffer.from(parts[2] as string, "utf8");
  if (!UUID.test(visitorId)) return null;
  const expected = Buffer.from(sign(secret, shopId, visitorId), "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return visitorId;
}
