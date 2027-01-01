"use client";

import { DASHBOARD_ROOT, PRODUCT_NAME, activeNavKey, visibleNavItems } from "@chatdukan/shared";
import { useActiveShop, useAuth, useInboxRealtime, useNotifications } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useIsAdmin } from "../lib/use-is-admin";
import { OnboardingGate } from "./onboarding-wizard";
import { ThemeButton } from "./theme-button";

/** The places in the bottom bar on a phone (phase 289). Only those the person may open are shown. */
const BOTTOM_KEYS: readonly string[] = ["home", "conversations", "cashflow", "settings"];

/**
 * The frame of every dashboard page (phase 12): a menu at the start edge on wide screens, a drawer on narrow ones, a skip
 * link, and the page itself. Layout uses start and end only, never left and right, so Urdu (right to left) mirrors by itself
 * (a test fails on physical directions). The menu is a convenience: the server checks every permission again.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const { signOut } = useAuth();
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

      <nav id="primary-nav" aria-label={t("nav.mainNavigation")} className={`${open ? "block" : "hidden"} border-b border-slate-200 md:block md:w-60 md:shrink-0 md:border-b-0 md:border-e`}>
        <div className="hidden p-4 text-lg font-semibold md:block">{PRODUCT_NAME}</div>
        <p className="truncate px-4 pb-2 pt-3 text-sm text-slate-600 md:pt-0">{activeShop?.name ?? t("nav.noShop")}</p>
        <ul className="flex flex-col gap-1 px-2">
          {items.map((item) => (
            <li key={item.key}>
              <Link
                href={item.path}
                aria-current={item.key === current ? "page" : undefined}
                className={`block rounded px-3 py-2 text-sm ${item.key === current ? "bg-slate-900 text-white" : "text-slate-900 hover:bg-slate-100"}`}
              >
                {t(item.labelKey)}
                {item.key === "notifications" && unread > 0 && (
                  <span aria-label={t("notifications.unreadCount", { n: unread })} className="ms-2 rounded-full bg-red-700 px-2 text-xs text-white">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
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
        <div className="p-4">
          <button type="button" onClick={() => void signOut().catch(() => undefined)} className="text-sm text-slate-600 underline">
            {t("auth.signOut")}
          </button>
        </div>
      </nav>

      <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 pb-24 text-start md:p-8">
        {allowed ? (showWizard ? <OnboardingGate /> : children) : null}
      </main>

      <nav aria-label={t("nav.mainNavigation")} className="fixed inset-x-0 bottom-0 flex gap-1 border-t border-slate-200 bg-white p-2 md:hidden">
        {items
          .filter((i) => BOTTOM_KEYS.includes(i.key))
          .map((i) => (
            <Link
              key={i.key}
              href={i.path}
              aria-current={i.key === current ? "page" : undefined}
              className={`flex-1 truncate rounded-xl py-3 text-center text-xs ${i.key === current ? "bg-slate-900 font-semibold text-white" : "text-slate-600"}`}
            >
              {t(i.labelKey)}
            </Link>
          ))}
      </nav>
    </div>
  );
}
