import { ACCOUNT_DELETION_CONFIRM_WORD } from "./account-deletion.js";
import type { AccountDeletionRequest, AccountDeletionShopChoice } from "./account-deletion.js";

/**
 * Phase 164: the small decisions of the account deletion screens, kept here so the web and the phone act the same and the rules are tested once.
 * What the person picked for each shop they own alone: `close`, or `transfer` to one member (`newOwnerUserId`). Nothing is picked until the person picks.
 */
export interface FlowShop {
  shop_id: string;
  candidates: { user_id: string }[];
}
export type FlowPick = { choice: "close" } | { choice: "transfer"; newOwnerUserId: string };

/** The request choices, or null while a shop has no valid pick (a transfer must name one of that shop's candidates; a shop without candidates can only close). */
export function buildChoices(
  shops: readonly FlowShop[],
  picks: Readonly<Record<string, FlowPick | undefined>>,
): AccountDeletionShopChoice[] | null {
  const out: AccountDeletionShopChoice[] = [];
  for (const shop of shops) {
    const p = picks[shop.shop_id];
    if (p === undefined) return null;
    if (p.choice === "close") out.push({ shop_id: shop.shop_id, choice: "close" });
    else if (shop.candidates.some((c) => c.user_id === p.newOwnerUserId))
      out.push({ shop_id: shop.shop_id, choice: "transfer", new_owner_user_id: p.newOwnerUserId });
    else return null;
  }
  return out;
}

/** The word must be typed exactly (capital letters, no spaces around): "DELETE". */
export function confirmWordOk(typed: string): boolean {
  return typed.trim() === ACCOUNT_DELETION_CONFIRM_WORD;
}

export function buildRequest(
  choices: AccountDeletionShopChoice[],
  typed: string,
): AccountDeletionRequest | null {
  return confirmWordOk(typed) ? { choices, confirm: ACCOUNT_DELETION_CONFIRM_WORD } : null;
}

/** Whole days left, never below 0 (a due date in the past reads as 0 days: the erase runs at the next 15 minute run). */
export function daysLeft(dueAt: string, now: Date): number {
  const ms = Date.parse(dueAt) - now.getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 86_400_000)) : 0;
}

/** The date as the person reads it in their language (never throws on a bad value). */
export function dueDateLabel(dueAt: string, locale: string): string {
  const d = new Date(dueAt);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
