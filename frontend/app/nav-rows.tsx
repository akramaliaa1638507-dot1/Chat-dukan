"use client";

import { visibleNavItems } from "@chatdukan/shared";
import { useActiveShop } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";

/** A card of links to menu places the person may open (phase 309). */
export function NavRows({ keys }: { keys: readonly string[] }) {
  const { t } = useTranslation();
  const { activeShop } = useActiveShop();
  const settingUp = activeShop?.status === "onboarding" && activeShop.permissions.includes("settings.write");
  const items = visibleNavItems({ permissions: activeShop?.permissions ?? [], settingUp, hasShop: activeShop !== null, platform: "web" });
  const list = keys.flatMap((k) => items.filter((i) => i.key === k));
  if (list.length === 0) return null;
  return (
    <ul className="mt-4 divide-y divide-slate-200 rounded-2xl border border-slate-200">
      {list.map((i) => (
        <li key={i.key}>
          <Link href={i.path} className="flex justify-between gap-3 p-4 text-sm font-medium">
            {t(i.labelKey)}
            <span aria-hidden="true">›</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
