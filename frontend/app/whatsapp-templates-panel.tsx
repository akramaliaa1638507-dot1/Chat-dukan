"use client";

import type { ShopMembership } from "@chatdukan/shared";
import { TEMPLATE_BODY_MAX, templateVariableCount } from "@chatdukan/shared";
import {
  useActiveShop,
  useCreateWhatsAppTemplate,
  useSyncWhatsAppTemplates,
  useWhatsAppTemplates,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const field = "rounded border border-slate-300 px-2 py-1";
const LANGUAGES = ["en", "ur", "en_US", "ar", "hi"] as const;
const CATEGORIES = ["utility", "marketing", "authentication"] as const;

/**
 * WhatsApp message templates (phase 22D): the list with Meta's approval status, a button that asks Meta for the current status, and a form
 * that sends a new template for approval. Needs integrations.manage (the server decides). Meta's rules for the text are shown as Meta's own
 * refusal; the form only checks the placeholders (1, 2, 3 in order) and one example per placeholder.
 */
export function WhatsAppTemplatesPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("integrations.manage")) return null;
  return <Templates shop={activeShop} />;
}

function Templates({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useWhatsAppTemplates(shop.id);
  const create = useCreateWhatsAppTemplate(shop.id);
  const sync = useSyncWhatsAppTemplates(shop.id);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>("en");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("utility");
  const [body, setBody] = useState("");
  const [examples, setExamples] = useState<string[]>([]);

  const variables = templateVariableCount(body);
  const filled =
    variables !== null &&
    examples.slice(0, variables).length === variables &&
    examples.slice(0, variables).every((e) => e.trim().length > 0);
  const valid =
    /^[a-z0-9_]{1,100}$/.test(name) &&
    body.trim().length > 0 &&
    body.length <= TEMPLATE_BODY_MAX &&
    variables !== null &&
    filled;

  const submit = () => {
    if (!valid || variables === null) return;
    create.mutate(
      {
        name,
        language_code: language,
        category,
        body: body.trim(),
        examples: examples.slice(0, variables).map((e) => e.trim()),
      },
      {
        onSuccess: () => {
          setName("");
          setBody("");
          setExamples([]);
        },
      },
    );
  };

  return (
    <section className="mt-10 flex flex-col gap-3 text-sm">
      <h2 className="text-xl font-semibold">{t("whatsapp.templates.title")}</h2>
      <p className="text-slate-600">{t("whatsapp.templates.intro")}</p>
      <p className="text-slate-600">{t("whatsapp.templates.sendLater")}</p>

      {list.isPending && <p>{t("whatsapp.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data &&
        (list.data.templates.length === 0 ? (
          <p className="font-medium">{t("whatsapp.templates.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {list.data.templates.map((tpl) => (
              <li key={tpl.id} className="rounded border border-slate-200 p-3">
                <p className="font-medium" dir="ltr">
                  {tpl.name} <span className="text-slate-500">({tpl.language_code})</span>
                </p>
                <p className="whitespace-pre-wrap" dir="auto">
                  {tpl.body}
                </p>
                <p
                  className={
                    tpl.status === "approved"
                      ? "text-green-700"
                      : tpl.status === "pending"
                        ? "text-slate-600"
                        : "text-red-700"
                  }
                >
                  {t(`whatsapp.templates.status.${tpl.status}`)}
                </p>
                <p className="text-slate-600">
                  {t(`whatsapp.templates.categories.${tpl.category}`)} ·{" "}
                  {t("whatsapp.templates.values", { count: tpl.variables })}
                </p>
                {tpl.rejected_reason && (
                  <p className="text-slate-600" dir="ltr">
                    {t("whatsapp.templates.reason", { reason: tpl.rejected_reason })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ))}

      <button
        type="button"
        className={button}
        disabled={sync.isPending}
        onClick={() => sync.mutate()}
      >
        {sync.isPending ? t("whatsapp.templates.syncing") : t("whatsapp.templates.sync")}
      </button>
      {sync.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(sync.error)}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2 rounded border border-slate-200 p-3">
        <label className="flex flex-col gap-1">
          {t("whatsapp.templates.name")}
          <input
            className={field}
            dir="ltr"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("whatsapp.templates.language")}
          <select
            className={field}
            value={language}
            onChange={(e) => setLanguage(e.target.value as (typeof LANGUAGES)[number])}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("whatsapp.templates.category")}
          <select
            className={field}
            value={category}
            onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`whatsapp.templates.categories.${c}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("whatsapp.templates.body")}
          <textarea
            className={field}
            dir="auto"
            rows={4}
            value={body}
            maxLength={TEMPLATE_BODY_MAX}
            onChange={(e) => setBody(e.target.value)}
          />
          <span className="text-slate-600">
            {t("whatsapp.templates.bodyHint", { first: "{{1}}", second: "{{2}}" })}
          </span>
        </label>
        {Array.from({ length: variables ?? 0 }, (_v, i) => (
          <label key={i} className="flex flex-col gap-1">
            {t("whatsapp.templates.example", { n: i + 1 })}
            <input
              className={field}
              dir="auto"
              value={examples[i] ?? ""}
              maxLength={200}
              onChange={(e) =>
                setExamples((prev) => {
                  const next = [...prev];
                  next[i] = e.target.value;
                  return next;
                })
              }
            />
          </label>
        ))}
        <button
          type="button"
          className={button}
          disabled={!valid || create.isPending}
          onClick={submit}
        >
          {create.isPending ? t("whatsapp.templates.creating") : t("whatsapp.templates.create")}
        </button>
        {create.isError && (
          <p role="alert" className="text-red-700">
            {errorMessage(create.error)}
          </p>
        )}
      </div>
    </section>
  );
}
