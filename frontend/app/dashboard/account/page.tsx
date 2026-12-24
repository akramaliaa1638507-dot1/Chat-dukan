"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { AccountDeletionPanel } from "../../account-deletion-panel";
import { AccountPanel } from "../../account-panel";
import { LanguageSwitcher } from "../../language-switcher";
import { MfaPanel } from "../../mfa-panel";

export default function AccountPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.accountTitle")}</h1>
      <AccountPanel />
      <MfaPanel />
      <LanguageSwitcher />
      <AccountDeletionPanel />
    </div>
  );
}
