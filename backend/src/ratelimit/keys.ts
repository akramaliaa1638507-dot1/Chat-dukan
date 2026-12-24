import type { Request } from "express";

/**
 * Who a limit counts. Kinds map to the principals in docs/03 section 7 and docs/05: a person (`user`),
 * a customer of a shop (`customer`, phase 19), a shop, an AI agent, an AI scope (shop or platform) and an outside provider.
 */
export type PrincipalKind = "user" | "shop" | "agent" | "scope" | "provider" | "ip" | "customer";

export function principalKey(kind: PrincipalKind, id: string): string {
  return `${kind}:${id}`;
}

/** Expands an IPv6 address to its 8 groups, or returns null when it is not a plain IPv6 address. */
function expandIpv6(ip: string): string[] | null {
  const noZone = ip.split("%")[0] ?? ip;
  if (!/^[0-9a-f:]+$/i.test(noZone) || !noZone.includes(":")) return null;
  const halves = noZone.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? left.length !== 8 : missing < 1) return null;
  const groups = [...left, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => g.toLowerCase().padStart(4, "0"));
}

/**
 * One key per client network. IPv4-mapped IPv6 becomes the plain IPv4 address. A whole IPv6 /64 counts as
 * ONE client, because one home or phone connection owns billions of addresses and could otherwise get a
 * fresh limit on every request.
 */
export function normalizeIp(ip: string | undefined): string {
  if (!ip) return "unknown";
  const lower = ip.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped?.[1]) return mapped[1];
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) return lower;
  const groups = expandIpv6(lower);
  return groups ? `v6:${groups.slice(0, 4).join(":")}` : lower.slice(0, 64);
}

/** req.ip is correct only when TRUST_PROXY_HOPS matches the real number of proxies (docs/03 section 19). */
export const ipKey = (req: Request): string => principalKey("ip", normalizeIp(req.ip));
export const userKey = (req: Request): string | null => (req.auth ? principalKey("user", req.auth.userId) : null);
/** Only meaningful AFTER requireShop: the id comes from a real membership, never from the URL. */
export const shopKey = (req: Request): string | null => (req.shop ? principalKey("shop", req.shop.id) : null);
