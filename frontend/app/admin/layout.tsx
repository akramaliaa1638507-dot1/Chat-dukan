"use client";

import { useAuth } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { AccessGate } from "../access-gate";

// The admin menu. A link grants nothing: each page asks the server, which checks the role in the database.
const ADMIN_LINKS = [
  { href: "/admin/ai-setup", label: "adminAiSetup.title" },
  { href: "/admin/ai", label: "adminAi.title" },
] as const;

/**
 * Everything under /admin (phase 149) needs a signed-in person who has passed the server's access check (second factor, verified email), like /dashboard.
 * Whether the person is platform staff is NOT decided here: every admin route answers by the role in the database, and the screen shows what it answers.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { status } = useAuth();

  useEffect(() => {
    if (status === "signedOut") router.replace("/");
  }, [status, router]);

  if (status !== "signedIn") return <p className="p-8 text-sm">{t("auth.loading")}</p>;
  return (
    <AccessGate>
      <main className="mx-auto max-w-2xl p-4 sm:p-8">
        <nav className="mb-4 flex flex-wrap gap-4 text-sm underline">
          {ADMIN_LINKS.map((l) => (
            <Link key={l.href} href={l.href}>
              {t(l.label)}
            </Link>
          ))}
        </nav>
        {children}
      </main>
    </AccessGate>
  );
}
