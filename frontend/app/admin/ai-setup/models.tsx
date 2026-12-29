"use client";

import { buildModelRequest, microToInput, type ModelForm } from "@chatdukan/shared";
import { useAdminAiSetup, useSaveAdminAiModel } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Check, Result, Text, button, field } from "./fields";

const PROVIDERS = ["openai", "anthropic", "gemini"] as const;
const EMPTY: ModelForm = { provider: "openai", model: "", input: "", output: "", audio: "", currency: "USD", structured: true, vision: false, hears: false, active: true, reason: "" };

export function Models() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const setup = useAdminAiSetup();
  const save = useSaveAdminAiModel();
  const [form, setForm] = useState<ModelForm>(EMPTY);
  const set = <K extends keyof ModelForm>(key: K) => (value: ModelForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const request = buildModelRequest(form);
  return (
    <section className="mt-6 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAiSetup.models")}</h2>
      {setup.isPending && <p>{t("billing.loading")}</p>}
      {setup.isError && <p role="alert" className="text-red-700">{errorMessage(setup.error)}</p>}
      {setup.data?.models.length === 0 && <p>{t("adminAiSetup.noModels")}</p>}
      <ul>
        {setup.data?.models.map((m) => (
          <li key={`${m.provider}/${m.model}`} className="mt-2">
            <span dir="ltr">{m.provider} / {m.model}: {microToInput(m.input_per_million_micro)} → {microToInput(m.output_per_million_micro)} {m.currency}</span>
            {!m.active && <span> ({t("adminAiSetup.off")})</span>}
            <button type="button" className={`${button} ms-2`} onClick={() => setForm({
              provider: m.provider, model: m.model, input: microToInput(m.input_per_million_micro), output: microToInput(m.output_per_million_micro),
              audio: m.audio_per_minute_micro === null ? "" : microToInput(m.audio_per_minute_micro), currency: m.currency,
              structured: m.supports_structured, vision: m.supports_vision, hears: m.supports_audio, active: m.active, reason: "",
            })}>{t("adminAiSetup.change")}</button>
          </li>
        ))}
      </ul>
      <label className="mt-3 block">{t("adminAiSetup.provider")}
        <select className={field} value={form.provider} onChange={(e) => set("provider")(e.target.value)}>
          {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <Text label={t("adminAiSetup.model")} max={100} value={form.model} onChange={set("model")} />
      <Text label={t("adminAiSetup.inputPrice")} decimal value={form.input} onChange={set("input")} />
      <Text label={t("adminAiSetup.outputPrice")} decimal value={form.output} onChange={set("output")} />
      <Text label={t("adminAiSetup.audioPrice")} decimal value={form.audio} onChange={set("audio")} />
      <Text label={t("adminAiSetup.currency")} max={3} value={form.currency} onChange={set("currency")} />
      <Check label={t("adminAiSetup.structured")} checked={form.structured} onChange={set("structured")} />
      <Check label={t("adminAiSetup.vision")} checked={form.vision} onChange={set("vision")} />
      <Check label={t("adminAiSetup.hears")} checked={form.hears} onChange={set("hears")} />
      <Check label={t("adminAiSetup.active")} checked={form.active} onChange={set("active")} />
      <Text label={t("adminAiSetup.reason")} max={300} value={form.reason} onChange={set("reason")} />
      <button type="button" className={button} disabled={save.isPending || !request} onClick={() => request && save.mutate(request)}>{t("adminAiSetup.saveModel")}</button>
      <Result done={save.isSuccess} error={save.error} />
    </section>
  );
}
