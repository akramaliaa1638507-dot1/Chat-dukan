"use client";

import { buildRouteRequest, modelKey, type RouteForm } from "@chatdukan/shared";
import { useAdminAiSetup, useAdminPrompts, useSaveAdminAiRoute } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Check, Result, Text, button, field } from "./fields";

const KINDS = ["customer_chat", "merchant_assistant", "company_assistant", "logistics_exception"] as const;
const EMPTY: RouteForm = { name: "", primary: "", fallback: "", kinds: [], vision: false, active: true, reason: "" };

export function Routes() {
  const { t } = useTranslation();
  const setup = useAdminAiSetup();
  const prompts = useAdminPrompts();
  const save = useSaveAdminAiRoute();
  const [form, setForm] = useState<RouteForm>(EMPTY);
  const set = <K extends keyof RouteForm>(key: K) => (value: RouteForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const request = buildRouteRequest(form);
  const models = setup.data?.models ?? [];
  // The routes the prompt checks run on. A check is a company_assistant call.
  const needed = [...new Set((prompts.data?.tasks ?? []).map((x) => x.route))];
  const missing = setup.data ? needed.filter((name) => !setup.data.routes.some((r) => r.name === name)) : [];
  const select = (label: string, key: "primary" | "fallback") => (
    <label className="mt-2 block">{label}
      <select className={field} dir="ltr" value={form[key]} onChange={(e) => set(key)(e.target.value)}>
        <option value="">{t("adminAiSetup.none")}</option>
        {models.map((m) => <option key={modelKey(m.provider, m.model)} value={modelKey(m.provider, m.model)}>{modelKey(m.provider, m.model)}</option>)}
      </select>
    </label>
  );
  return (
    <section className="mt-6 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAiSetup.routes")}</h2>
      {missing.length > 0 && <p className="text-amber-800">{t("adminAiSetup.missingRoutes")} <span dir="ltr">{missing.join(", ")}</span></p>}
      <ul>
        {setup.data?.routes.map((r) => (
          <li key={r.name} className="mt-2">
            <span dir="ltr">{r.name}: {r.primary_provider}/{r.primary_model}</span>
            {!r.active && <span> ({t("adminAiSetup.off")})</span>}
            <button type="button" className={`${button} ms-2`} onClick={() => setForm({
              name: r.name, primary: modelKey(r.primary_provider, r.primary_model),
              fallback: r.fallback_provider && r.fallback_model ? modelKey(r.fallback_provider, r.fallback_model) : "",
              kinds: r.allowed_kinds, vision: r.needs_vision, active: r.active, reason: "",
            })}>{t("adminAiSetup.change")}</button>
          </li>
        ))}
      </ul>
      <Text label={t("adminAiSetup.routeName")} max={64} value={form.name} onChange={set("name")} />
      {select(t("adminAiSetup.primary"), "primary")}
      {select(t("adminAiSetup.fallback"), "fallback")}
      <fieldset className="mt-2">
        <legend>{t("adminAiSetup.kinds")}</legend>
        {KINDS.map((kind) => <Check key={kind} label={kind} checked={form.kinds.includes(kind)} onChange={(on) => set("kinds")(on ? [...form.kinds, kind] : form.kinds.filter((k) => k !== kind))} />)}
      </fieldset>
      {needed.includes(form.name.trim()) && !form.kinds.includes("company_assistant") && <p className="mt-2 text-amber-800">{t("adminAiSetup.needsCompany")}</p>}
      <Check label={t("adminAiSetup.needsVision")} checked={form.vision} onChange={set("vision")} />
      <Check label={t("adminAiSetup.active")} checked={form.active} onChange={set("active")} />
      <Text label={t("adminAiSetup.reason")} max={300} value={form.reason} onChange={set("reason")} />
      <button type="button" className={button} disabled={save.isPending || !request} onClick={() => request && save.mutate(request)}>{t("adminAiSetup.saveRoute")}</button>
      <Result done={save.isSuccess} error={save.error} />
    </section>
  );
}
