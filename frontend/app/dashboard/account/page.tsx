"use client";

import { useAdminAiSetup } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { ThemeSelect } from "../../theme-select";
import { AccountDeletionPanel } from "../../account-deletion-panel";
import { AccountPanel } from "../../account-panel";
import { LanguageSwitcher } from "../../language-switcher";
import { MfaPanel } from "../../mfa-panel";

export default function AccountPage() {
  const { t } = useTranslation();
  // Succeeds only for platform staff with a second factor; everyone else is refused by the server and sees no link.
  const admin = useAdminAiSetup();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.accountTitle")}</h1>
      {admin.isSuccess && (
        <Link href="/admin/ai-setup" className="mt-3 inline-block text-sm underline">
          {t("adminAiSetup.title")}
        </Link>
      )}
      <ThemeSelect />
      <AccountPanel />
      <MfaPanel />
      <LanguageSwitcher />
      <AccountDeletionPanel />
    </div>
  );
}
