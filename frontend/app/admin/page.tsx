"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { SpeedCheck } from "./speed-check";

const GROUPS = [
  { label: "adminHome.business", pages: [["shops", "adminHome.shops"], ["plans", "adminHome.plans"], ["packs", "adminHome.packs"], ["claims", "adminHome.claims"]] },
  { label: "adminHome.ai", pages: [["ai-setup", "adminHome.aiSetup"], ["ai", "adminHome.aiControls"], ["ai-usage", "adminHome.aiUsage"], ["runs", "adminHome.runs"]] },
  { label: "adminHome.system", pages: [["health", "adminHome.health"], ["jobs", "adminHome.jobs"], ["flags", "adminHome.flags"], ["sms", "adminHome.sms"]] },
] as const;

/** Every admin page in one place (phase 289). A tile grants nothing: each page asks the server. */
export default function AdminHomePage() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-2xl font-semibold">{t("adminHome.title")}</h1>
      {GROUPS.map((group) => (
        <section key={group.label} className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-slate-500">{t(group.label)}</h2>
          <ul className="grid grid-cols-2 gap-3">
            {group.pages.map(([path, label]) => (
              <li key={path}>
                <Link href={`/admin/${path}`} className="flex min-h-20 items-end rounded-2xl border border-slate-200 p-4 text-sm font-semibold hover:bg-slate-100">
                  {t(label)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <SpeedCheck />
    </div>
  );
}
