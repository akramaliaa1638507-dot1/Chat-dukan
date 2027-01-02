"use client";

import { useAuth } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { ThemeSelect } from "../../theme-select";
import { AccountDeletionPanel } from "../../account-deletion-panel";
import { AccountPanel } from "../../account-panel";
import { LanguageSwitcher } from "../../language-switcher";
import { PasskeyButton } from "../../passkey-button";
import { NavRows } from "../../nav-rows";
import { MfaPanel } from "../../mfa-panel";

export default function AccountPage() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.accountTitle")}</h1>
      <AccountPanel />
      <NavRows keys={["billing"]} />
      <h2 className="mt-6 text-xs text-slate-500">{t("appNav.preferences")}</h2>
      <ThemeSelect />
      <LanguageSwitcher />
      <h2 className="mt-6 text-xs text-slate-500">{t("appNav.security")}</h2>
      <PasskeyButton add />
      <MfaPanel />
      <div className="mt-6 divide-y divide-slate-200 rounded-2xl border border-slate-200 text-sm font-medium">
        <Link className="block p-4" href="/terms" lang="en">Terms and Conditions</Link>
        <Link className="block p-4" href="/privacy" lang="en">Privacy Policy</Link>
        <button type="button" onClick={() => void signOut().catch(() => undefined)} className="block w-full p-4 text-start">{t("auth.signOut")}</button>
      </div>
      <AccountDeletionPanel />
    </div>
  );
}
