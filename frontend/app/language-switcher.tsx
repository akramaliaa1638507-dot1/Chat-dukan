"use client";

import { useLanguage, useTranslation } from "@chatdukan/shared/i18n";

export function LanguageSwitcher() {
  const { t } = useTranslation();
  const { language, supported, setLanguage } = useLanguage();

  return (
    <section className="mt-6">
      <h2 className="text-sm font-medium text-slate-600">{t("language.title")}</h2>
      <div className="mt-2 flex gap-2">
        {supported.map((l) => (
          <button
            key={l.code}
            type="button"
            onClick={() => setLanguage(l.code)}
            aria-pressed={l.code === language}
            className={`rounded border px-3 py-1 text-sm ${
              l.code === language ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"
            }`}
          >
            {l.nameNative}
          </button>
        ))}
      </div>
    </section>
  );
}
