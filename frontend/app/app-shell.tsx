"use client";

import { DASHBOARD_ROOT, PRODUCT_NAME, activeNavKey, visibleNavItems } from "@chatdukan/shared";
import { useActiveShop, useAuth, useInboxRealtime, useNotifications } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useIsAdmin } from "../lib/use-is-admin";
import { NavIcon } from "./nav-icon";
import { OnboardingGate } from "./onboarding-wizard";
import { ThemeButton } from "./theme-button";

/** The places in the bottom bar on a phone (phase 289). Only those the person may open are shown. */
const BOTTOM_KEYS: readonly string[] = ["home", "conversations", "cashflow", "account"];

/** Menu groups (phase 308). A key not listed here falls into "setup", so nothing gets lost. */
const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ["daily", ["home", "conversations", "notifications", "assistant", "customers"]],
  ["orders", ["deliveries", "delivery_problems", "refunds", "refund_advice"]],
  ["products", ["products", "inventory", "catalog"]],
  ["setup", ["cashflow", "settings"]],
];
/** Opened from the Connections page. The other missing keys are on Settings or Account (phase 309). */
const CONNECTIONS: readonly string[] = ["whatsapp", "web_chat", "meta_chat", "telegram", "email", "sms", "shopify", "woocommerce", "google_sheets"];

/**
 * The frame of every dashboard page (phase 12): a menu at the start edge on wide screens, a drawer on narrow ones, a skip
 * link, and the page itself. Layout uses start and end only, never left and right, so Urdu (right to left) mirrors by itself
 * (a test fails on physical directions). The menu is a convenience: the server checks every permission again.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const { user } = useAuth();
  const { activeShop, isLoading } = useActiveShop();
  const [open, setOpen] = useState(false);
  const isAdmin = useIsAdmin();
  // Live signals for the inbox and customers (phase 20), only for a ready shop and a person who may read conversations.
  useInboxRealtime(activeShop?.id ?? null, activeShop !== null && activeShop.status !== "onboarding" && activeShop.permissions.includes("conversations.read"));
  // The unread number beside "Notifications" (phase 23-2); asked again every 30 seconds.
  const unread = useNotifications(activeShop?.id ?? null, activeShop !== null && activeShop.status !== "onboarding" && activeShop.permissions.includes("conversations.read")).data?.unread_count ?? 0;
  const menuButton = useRef<HTMLButtonElement>(null);

  const settingUp = activeShop?.status === "onboarding" && activeShop.permissions.includes("settings.write");
  const items = visibleNavItems({ permissions: activeShop?.permissions ?? [], settingUp, hasShop: activeShop !== null, platform: "web" });
  const current = activeNavKey(pathname);
  const allowed = current === null || items.some((i) => i.key === current);

  // A place the person may not use (a typed address, an old bookmark) goes back home once we know their shop.
  useEffect(() => {
    if (!isLoading && !allowed) router.replace(DASHBOARD_ROOT);
  }, [isLoading, allowed, router]);

  // The drawer closes after navigating and on Escape, and focus returns to the button that opened it.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const bottom = items.filter((i) => BOTTOM_KEYS.includes(i.key) && !(i.key === "cashflow" && items.some((x) => x.key === "conversations")));
  const link = (item: (typeof items)[number]) => (
    <li key={item.key}>
      <Link
        href={item.path}
        aria-current={item.key === current ? "page" : undefined}
        className={`flex items-center gap-3 rounded-lg px-3 py-3 text-sm md:py-2 ${item.key === current ? "bg-slate-900 text-white" : "text-slate-900 hover:bg-slate-100"}`}
      >
        <NavIcon name={item.key} />
        {t(item.labelKey)}
        {item.key === "notifications" && unread > 0 && (
          <span aria-label={t("notifications.unreadCount", { n: unread })} className="ms-2 rounded-full bg-red-700 px-2 text-xs text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>
    </li>
  );

  const showWizard = settingUp && current !== "account";

  return (
    <div className="min-h-screen md:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        {t("nav.skipToContent")}
      </a>

      <header className="flex items-center justify-between gap-3 border-b border-slate-200 p-3 md:hidden">
        <span className="truncate font-medium">{activeShop?.name ?? PRODUCT_NAME}</span>
        <div className="flex shrink-0 gap-2">
        <ThemeButton />
        <button
          ref={menuButton}
          type="button"
          aria-expanded={open}
          aria-controls="primary-nav"
          aria-label={open ? t("nav.closeMenu") : t("nav.openMenu")}
          onClick={() => setOpen((v) => !v)}
          className="rounded border border-slate-300 px-3 py-1 text-sm"
        >
          {t("nav.menu")}
        </button>
        </div>
      </header>

      <nav id="primary-nav" aria-label={t("nav.mainNavigation")} className={`${open ? "block" : "hidden"} fixed inset-0 z-20 overflow-y-auto bg-white pb-24 md:static md:block md:w-60 md:shrink-0 md:border-e md:border-slate-200 md:pb-4`}>
        <div className="flex items-center justify-between p-4 text-lg font-semibold">
          {PRODUCT_NAME}
          <button type="button" onClick={() => setOpen(false)} className="rounded border border-slate-300 px-3 py-1 text-sm md:hidden">{t("nav.closeMenu")}</button>
        </div>
        <Link href="/dashboard/account" className="mx-2 block rounded-2xl border border-slate-200 p-3">
          <span className="block truncate font-semibold">{activeShop?.name ?? t("nav.noShop")}</span>
          <span className="block truncate text-sm text-slate-600" dir="ltr">{user?.email}</span>
        </Link>
        {GROUPS.map(([group, keys]) => {
          const list = keys.flatMap((k) => items.filter((i) => i.key === k));
          const connections = group === "setup" && items.some((i) => CONNECTIONS.includes(i.key));
          if (list.length === 0 && !connections) return null;
          return (
            <div key={group} className="mt-3 border-t border-slate-200 px-2 pt-3">
              <ul className="flex flex-col gap-1">
                {list.map(link)}
                {connections && (
                  <li>
                    <Link href="/dashboard/connections" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm text-slate-900 md:py-2">
                      <NavIcon name="connections" />
                      {t("appNav.connections")}
                    </Link>
                  </li>
                )}
              </ul>
            </div>
          );
        })}
        {isAdmin && (
          <div className="px-2 pt-3">
            <Link href="/admin" className="block rounded-xl border border-blue-300 px-3 py-3 text-sm font-semibold text-blue-700">
              {t("adminHome.title")}
            </Link>
          </div>
        )}
        <div className="hidden px-4 pt-3 md:block">
          <ThemeButton />
        </div>
      </nav>

      <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 pb-24 text-start md:p-8">
        {allowed ? (showWizard ? <OnboardingGate /> : children) : null}
      </main>

      <nav aria-label={t("nav.mainNavigation")} className="fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t border-slate-200 bg-white p-2 md:hidden">
        {bottom.map((i) => (
          <Link
            key={i.key}
            href={i.path}
            onClick={() => setOpen(false)}
            aria-current={i.key === current ? "page" : undefined}
            className={`flex-1 truncate rounded-xl py-3 text-center text-xs ${i.key === current && !open ? "bg-slate-900 font-semibold text-white" : "text-slate-600"}`}
          >
            {t(i.labelKey)}
          </Link>
        ))}
        <button type="button" aria-expanded={open} aria-controls="primary-nav" onClick={() => setOpen((v) => !v)} className={`flex-1 rounded-xl py-3 text-xs ${open ? "bg-slate-900 font-semibold text-white" : "text-slate-600"}`}>
          {t("nav.menu")}
        </button>
      </nav>
    </div>
  );
}
