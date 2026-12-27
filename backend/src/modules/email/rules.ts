/** Pure rules for the customer email channel (phases 204, 205). NOT WIRED: nothing imports this yet. */

export type AuthResults = { dkim: { domain: string; pass: boolean }[] };
export type Headers = Record<string, string | undefined>; // keys in lower case

const LOCAL = /^[a-z0-9._%+'=-]{1,64}$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** One bare address, lower case, or null. Display names and lists are refused. */
export function normalizeEmail(raw: string): string | null {
  const parts = raw.trim().toLowerCase().split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts as [string, string];
  return LOCAL.test(local) && DOMAIN.test(domain) ? `${local}@${domain}` : null;
}

/** The shop key of a recipient on our inbound domain, or null. */
export function shopKeyFromRecipient(recipient: string, inboundDomain: string): string | null {
  const email = normalizeEmail(recipient);
  if (!email) return null;
  const [local, domain] = email.split("@") as [string, string];
  return domain === inboundDomain.toLowerCase() ? local : null;
}

/** Mail that must never get an automatic reply or open a conversation (loops, bounces, bulk). */
export function isAutomatedMail(from: string, headers: Headers, inboundDomain: string): boolean {
  const email = normalizeEmail(from);
  if (!email) return true;
  const [local, domain] = email.split("@") as [string, string];
  const auto = headers["auto-submitted"]?.trim().toLowerCase();
  if (auto && auto !== "no") return true;
  if (/^(bulk|list|junk)$/i.test(headers["precedence"]?.trim() ?? "")) return true;
  if (headers["list-id"] || headers["list-unsubscribe"]) return true;
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)$/.test(local)) return true;
  return domain === inboundDomain.toLowerCase();
}

/**
 * True only when a passing DKIM signature belongs to the exact From domain. SPF is ignored:
 * it checks the envelope sender, not From. Stricter than DMARC (no subdomain alignment).
 */
export function senderIsAuthenticated(from: string, auth: AuthResults): boolean {
  const domain = normalizeEmail(from)?.split("@")[1];
  return !!domain && auth.dkim.some((d) => d.pass && d.domain.toLowerCase() === domain);
}

/**
 * The channel_identities.external_id of a sender. The database allows one conversation per identity, so mail
 * that fails DKIM gets its own "unverified:" identity and never lands in the authenticated thread.
 */
export function senderIdentity(from: string, auth: AuthResults): string | null {
  const email = normalizeEmail(from);
  if (!email) return null;
  const id = senderIsAuthenticated(email, auth) ? email : `unverified:${email}`;
  return id.length <= 200 ? id : null;
}

/** Email is never proof of identity: no order details are sent automatically on this channel. */
export const EMAIL_MAY_DISCLOSE_ORDER_DETAILS = false;
