"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useIsAdmin } from "../../../lib/use-is-admin";
import { ThemeSelect } from "../../theme-select";
import { AccountDeletionPanel } from "../../account-deletion-panel";
import { AccountPanel } from "../../account-panel";
import { LanguageSwitcher } from "../../language-switcher";
import { MfaPanel } from "../../mfa-panel";

export default function AccountPage() {
  const { t } = useTranslation();
  // Succeeds only for platform staff with a second factor; everyone else is refused by the server and sees no link.
  const isAdmin = useIsAdmin();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.accountTitle")}</h1>
      {isAdmin && (
        <Link href="/admin" className="mt-3 inline-block text-sm underline">
          {t("adminHome.title")}
        </Link>
      )}
      <ThemeSelect />
      <AccountPanel />
      <MfaPanel />
      <LanguageSwitcher />
      <AccountDeletionPanel />
      {/* Phase 304: the same two links the phone app has. */}
      <p className="mt-6 flex gap-4 text-sm">
        <Link className="underline" href="/privacy">Privacy Policy</Link>
        <Link className="underline" href="/terms">Terms and Conditions</Link>
      </p>
    </div>
  );
}
