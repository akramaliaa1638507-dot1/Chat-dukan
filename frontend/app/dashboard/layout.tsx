"use client";

import { useAuth } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { AccessGate } from "../access-gate";
import { AppShell } from "../app-shell";

/**
 * Everything under /dashboard needs a signed-in person who has passed the server's access check (second factor, verified
 * email). Signed-out visitors go to the start page. The shell is drawn only when the gate is open.
 */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { status } = useAuth();

  useEffect(() => {
    if (status === "signedOut") router.replace("/");
  }, [status, router]);

  if (status !== "signedIn") return <p className="p-8 text-sm">{t("auth.loading")}</p>;
  return (
    <AccessGate>
      <AppShell>{children}</AppShell>
    </AccessGate>
  );
}
