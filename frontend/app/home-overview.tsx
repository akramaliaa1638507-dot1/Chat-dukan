"use client";

import { visibleNavItems } from "@chatdukan/shared";
import type { ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useCashflowSummary, useOrdersToday } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { MoneyCard } from "./cashflow-money-card";

const SHORTCUTS: readonly string[] = ["conversations", "products", "deliveries", "refunds", "cashflow", "assistant", "settings", "billing"];

/** Home (phase 288): the money first, then big shortcuts to what this person may open. */
export function HomeOverview() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding") return null;
  return <Overview shop={activeShop} />;
}

function Overview({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const summary = useCashflowSummary(shop.permissions.includes("cashflow.read") ? shop.id : null);
  const orders = useOrdersToday(shop.permissions.includes("orders.read") ? shop.id : null);
  const items = visibleNavItems({ permissions: shop.permissions, settingUp: false, hasShop: true, platform: "web" }).filter((i) => SHORTCUTS.includes(i.key));

  return (
    <div className="mt-4 flex flex-col gap-3 text-sm">
      {summary.data?.balances.map((b) => (
        <Link key={b.currency} href="/dashboard/cashflow">
          <MoneyCard balances={b} />
        </Link>
      ))}
      {orders.data && (
        <p className="flex justify-between gap-3 rounded-2xl border border-slate-200 p-4 font-semibold">
          <span>{t("homeToday.today", { n: orders.data.today })}</span>
          <span>{t("homeToday.waiting", { n: orders.data.waiting })}</span>
        </p>
      )}
      <ul className="grid grid-cols-2 gap-3">
        {items.map((i) => (
          <li key={i.key}>
            <Link href={i.path} className="flex min-h-20 items-end rounded-2xl border border-slate-200 p-4 font-semibold hover:bg-slate-100">
              {t(i.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
