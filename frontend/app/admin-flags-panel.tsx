"use client";

import { COUNTRIES, getCountry } from "@chatdukan/shared";
import {
  useAdminFlagChanges,
  useAdminFlags,
  useAdminRole,
  useClearAdminFlag,
  useSetAdminFlag,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { ReactNode } from "react";

type Scope = "global" | "country" | "shop";
type FlagData = NonNullable<ReturnType<typeof useAdminFlags>["data"]>;
type Target = { flag_key: string; scope: Scope; scope_value: string | null };
type Pending = (Target & { kind: "set"; enabled: boolean }) | (Target & { kind: "clear" });

const READ_ROLES = ["support", "engineer", "super_admin"];
const CHANGE_ROLES = ["engineer", "super_admin"];
const REASON_MAX = 300;
const LOG_STEP = 20;
const LOG_MAX = 100;
const SHOP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const button = "rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1";

/**
 * Platform admin screen of the feature flags (phase 149, brief item 13). Reads and writes only through the admin routes of phase 148: the server decides who may read (support,
 * engineer, super_admin) and who may change (engineer, super_admin), and every change needs a written reason that goes into the change log. The role shown here only decides which buttons are drawn.
 * Nothing here is saved on this device. Text from the server (reasons) is shown as text.
 */
export function AdminFlagsPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const role = useAdminRole();
  if (role.isPending) return <p className="text-sm">{t("adminFlags.loading")}</p>;
  if (role.error)
    return (
      <p role="alert" className="text-sm text-red-700">
        {errorMessage(role.error)}
      </p>
    );
  const name = role.data?.role ?? null;
  return (
    <div className="space-y-4 text-sm">
      <header className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{t("adminFlags.title")}</h1>
          <p className="text-slate-500">{t("adminFlags.subtitle")}</p>
        </div>
        {name && (
          <span className="rounded bg-slate-100 px-2 py-1 text-xs">
            {t("adminFlags.yourRole", { role: name })}
          </span>
        )}
      </header>
      {name === null ? (
        <p role="alert" className="text-slate-700">
          {t("adminFlags.notAdmin")}
        </p>
      ) : !READ_ROLES.includes(name) ? (
        <p role="alert" className="text-slate-700">
          {t("adminFlags.noAccess")}
        </p>
      ) : (
        <Flags canChange={CHANGE_ROLES.includes(name)} />
      )}
    </div>
  );
}

function targetLabel(
  t: ReturnType<typeof useTranslation>["t"],
  scope: Scope,
  value: string | null,
): string {
  if (scope === "global") return t("adminFlags.scopeGlobal");
  if (scope === "country")
    return `${getCountry(value ?? "")?.nameEn ?? value ?? ""} (${value ?? ""})`;
  return t("adminFlags.shopLabel", { id: (value ?? "").slice(0, 8) });
}

function Flags({ canChange }: { canChange: boolean }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminFlags();
  const setFlag = useSetAdminFlag();
  const clearFlag = useClearAdminFlag();
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (list.isPending) return <p>{t("adminFlags.loading")}</p>;
  if (list.error)
    return (
      <p role="alert" className="text-red-700">
        {errorMessage(list.error)}
      </p>
    );
  const data: FlagData = list.data;

  const ask = (p: Pending) => {
    setPending(p);
    setReason("");
    setProblem(null);
    setNotice(null);
  };
  const busy = setFlag.isPending || clearFlag.isPending;
  const confirm = () => {
    if (!pending) return;
    const text = reason.trim();
    if (text.length === 0) return setProblem(t("adminFlags.reasonNeeded"));
    if (text.length > REASON_MAX) return setProblem(t("adminFlags.reasonTooLong"));
    setProblem(null);
    const done = (r: { changed: boolean }) => {
      setPending(null);
      setNotice(r.changed ? t("adminFlags.saved") : t("adminFlags.nothingChanged"));
    };
    const failed = (e: unknown) => setProblem(errorMessage(e));
    const target = {
      flag_key: pending.flag_key,
      scope: pending.scope,
      scope_value: pending.scope_value,
      reason: text,
    };
    if (pending.kind === "set")
      setFlag.mutate({ ...target, enabled: pending.enabled }, { onSuccess: done, onError: failed });
    else clearFlag.mutate(target, { onSuccess: done, onError: failed });
  };

  const unknownRows = data.flags.filter((f) => !f.known);
  return (
    <>
      {!canChange && <p className="text-slate-600">{t("adminFlags.readOnly")}</p>}
      {notice && (
        <p role="status" className="text-slate-700">
          {notice}
        </p>
      )}
      {data.definitions.map((d) => (
        <FlagCard
          key={d.flag_key}
          def={d}
          rows={data.flags.filter((f) => f.flag_key === d.flag_key && f.known)}
          canChange={canChange}
          pending={pending}
          onAsk={ask}
          form={
            pending && pending.flag_key === d.flag_key ? (
              <ReasonBox
                pending={pending}
                reason={reason}
                onReason={setReason}
                problem={problem}
                busy={busy}
                onConfirm={confirm}
                onCancel={() => setPending(null)}
              />
            ) : null
          }
        />
      ))}
      {unknownRows.length > 0 && (
        <section className="space-y-2 rounded border border-slate-200 p-3">
          <h2 className="font-medium">{t("adminFlags.otherRows")}</h2>
          <ul className="divide-y divide-slate-200">
            {unknownRows.map((r) => (
              <li
                key={`${r.flag_key}/${r.scope}/${r.scope_value ?? ""}`}
                className="flex items-center justify-between gap-2 py-2"
              >
                <span>
                  <code>{r.flag_key}</code>{" "}
                  <span className="text-slate-500">
                    {targetLabel(t, r.scope, r.scope_value)} ·{" "}
                    {r.enabled ? t("adminFlags.on") : t("adminFlags.off")}
                  </span>
                </span>
                {canChange && (
                  <button
                    type="button"
                    className={plainButton}
                    onClick={() =>
                      ask({
                        kind: "clear",
                        flag_key: r.flag_key,
                        scope: r.scope,
                        scope_value: r.scope_value,
                      })
                    }
                  >
                    {t("adminFlags.clear")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {pending && unknownRows.some((r) => r.flag_key === pending.flag_key) && (
            <ReasonBox
              pending={pending}
              reason={reason}
              onReason={setReason}
              problem={problem}
              busy={busy}
              onConfirm={confirm}
              onCancel={() => setPending(null)}
            />
          )}
        </section>
      )}
      <ChangeLog />
    </>
  );
}

function FlagCard(props: {
  def: FlagData["definitions"][number];
  rows: FlagData["flags"];
  canChange: boolean;
  pending: Pending | null;
  onAsk: (p: Pending) => void;
  form: ReactNode;
}) {
  const { t } = useTranslation();
  const { def, rows, canChange, onAsk, form } = props;
  const [adding, setAdding] = useState(false);
  const [scope, setScope] = useState<Scope>(def.scopes[0] ?? "global");
  const [country, setCountry] = useState<string>(COUNTRIES[0].code);
  const [shopId, setShopId] = useState("");
  const [value, setValue] = useState(true);
  const shopOk = scope !== "shop" || SHOP_ID.test(shopId.trim().toLowerCase());
  const scopeValue =
    scope === "global" ? null : scope === "country" ? country : shopId.trim().toLowerCase();
  const taken = rows.some((r) => r.scope === scope && r.scope_value === scopeValue);

  return (
    <section className="space-y-2 rounded border border-slate-200 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <code>{def.flag_key}</code>
        <span className="text-xs text-slate-500">
          {t("adminFlags.defaultLabel", {
            value: def.default ? t("adminFlags.on") : t("adminFlags.off"),
          })}
        </span>
      </div>
      <p className="text-slate-600">{def.description}</p>
      {rows.length === 0 ? (
        <p className="flex items-center justify-between border-t border-slate-200 pt-2 text-slate-600">
          <span>{t("adminFlags.noRow")}</span>
          <span className="rounded bg-slate-100 px-2 py-1 text-xs">
            {def.default ? t("adminFlags.defaultOn") : t("adminFlags.defaultOff")}
          </span>
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 border-t border-slate-200">
          {rows.map((r) => (
            <li
              key={`${r.scope}/${r.scope_value ?? ""}`}
              className="flex items-center justify-between gap-2 py-2"
            >
              <span>
                {targetLabel(t, r.scope, r.scope_value)}
                <span className="block text-xs text-slate-500">
                  {new Date(r.updated_at).toLocaleString()}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {canChange ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.enabled}
                    onClick={() =>
                      onAsk({
                        kind: "set",
                        flag_key: r.flag_key,
                        scope: r.scope,
                        scope_value: r.scope_value,
                        enabled: !r.enabled,
                      })
                    }
                    className={`rounded px-3 py-1 text-xs ${r.enabled ? "bg-green-700 text-white" : "bg-slate-200 text-slate-800"}`}
                  >
                    {r.enabled ? t("adminFlags.on") : t("adminFlags.off")}
                  </button>
                ) : (
                  <span className="text-xs">
                    {r.enabled ? t("adminFlags.on") : t("adminFlags.off")}
                  </span>
                )}
                {canChange && (
                  <button
                    type="button"
                    className="text-xs text-slate-600 underline"
                    onClick={() =>
                      onAsk({
                        kind: "clear",
                        flag_key: r.flag_key,
                        scope: r.scope,
                        scope_value: r.scope_value,
                      })
                    }
                  >
                    {t("adminFlags.clear")}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canChange && !adding && !form && (
        <button type="button" className={plainButton} onClick={() => setAdding(true)}>
          {t("adminFlags.addRow")}
        </button>
      )}
      {canChange && adding && !form && (
        <div className="space-y-2 border-t border-slate-200 pt-2">
          {def.scopes.length > 1 && (
            <label className="block">
              {t("adminFlags.addScope")}
              <select
                className={`${input} ms-2`}
                value={scope}
                onChange={(e) => setScope(e.target.value as Scope)}
              >
                {def.scopes.map((s) => (
                  <option key={s} value={s}>
                    {s === "global"
                      ? t("adminFlags.scopeGlobal")
                      : s === "country"
                        ? t("adminFlags.scopeCountry")
                        : t("adminFlags.scopeShop")}
                  </option>
                ))}
              </select>
            </label>
          )}
          {scope === "country" && (
            <label className="block">
              {t("adminFlags.addCountry")}
              <select
                className={`${input} ms-2`}
                value={country}
                onChange={(e) => setCountry(e.target.value)}
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.nameEn} ({c.code})
                  </option>
                ))}
              </select>
            </label>
          )}
          {scope === "shop" && (
            <label className="block">
              {t("adminFlags.addShop")}
              <input
                className={`${input} ms-2 w-72 max-w-full`}
                dir="ltr"
                value={shopId}
                onChange={(e) => setShopId(e.target.value)}
              />
            </label>
          )}
          <label className="block">
            {t("adminFlags.addValue")}
            <select
              className={`${input} ms-2`}
              value={value ? "on" : "off"}
              onChange={(e) => setValue(e.target.value === "on")}
            >
              <option value="on">{t("adminFlags.on")}</option>
              <option value="off">{t("adminFlags.off")}</option>
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className={button}
              disabled={!shopOk || taken}
              onClick={() => {
                setAdding(false);
                onAsk({
                  kind: "set",
                  flag_key: def.flag_key,
                  scope,
                  scope_value: scopeValue,
                  enabled: value,
                });
              }}
            >
              {t("adminFlags.addAsk")}
            </button>
            <button type="button" className={plainButton} onClick={() => setAdding(false)}>
              {t("adminFlags.cancel")}
            </button>
          </div>
        </div>
      )}
      {form}
    </section>
  );
}

function ReasonBox(props: {
  pending: Pending;
  reason: string;
  onReason: (v: string) => void;
  problem: string | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { pending, reason, onReason, problem, busy, onConfirm, onCancel } = props;
  const target = targetLabel(t, pending.scope, pending.scope_value);
  const isOff = pending.kind === "set" && !pending.enabled;
  const question =
    pending.kind === "clear"
      ? t("adminFlags.askClear", { flag: pending.flag_key, target })
      : t("adminFlags.askSet", {
          flag: pending.flag_key,
          value: pending.enabled ? t("adminFlags.on") : t("adminFlags.off"),
          target,
        });
  return (
    <div className="space-y-2 rounded border border-slate-400 p-3">
      <p className="font-medium">{question}</p>
      {isOff && pending.scope === "global" && (
        <p className="text-slate-600">{t("adminFlags.globalOffNote")}</p>
      )}
      <label className="block text-xs text-slate-600">
        {t("adminFlags.reasonLabel")}
        <input
          className={`${input} mt-1 w-full text-sm`}
          value={reason}
          maxLength={REASON_MAX + 50}
          onChange={(e) => onReason(e.target.value)}
        />
      </label>
      {problem && (
        <p role="alert" className="text-red-700">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={plainButton} onClick={onCancel} disabled={busy}>
          {t("adminFlags.cancel")}
        </button>
        <button
          type="button"
          className={
            isOff || pending.kind === "clear"
              ? "rounded bg-red-700 px-3 py-1 text-white disabled:opacity-50"
              : button
          }
          onClick={onConfirm}
          disabled={busy}
        >
          {pending.kind === "clear"
            ? t("adminFlags.confirmClear")
            : pending.enabled
              ? t("adminFlags.confirmOn")
              : t("adminFlags.confirmOff")}
        </button>
      </div>
    </div>
  );
}

function ChangeLog() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [limit, setLimit] = useState(LOG_STEP);
  const log = useAdminFlagChanges(limit);
  const word = (v: boolean | null) =>
    v === null ? t("adminFlags.logNoRow") : v ? t("adminFlags.on") : t("adminFlags.off");
  return (
    <section className="space-y-2 rounded border border-slate-200 p-3">
      <h2 className="font-medium">{t("adminFlags.logTitle")}</h2>
      {log.isPending ? (
        <p>{t("adminFlags.loading")}</p>
      ) : log.error ? (
        <p role="alert" className="text-red-700">
          {errorMessage(log.error)}
        </p>
      ) : log.data.changes.length === 0 ? (
        <p className="text-slate-600">{t("adminFlags.logEmpty")}</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-200">
            {log.data.changes.map((c) => (
              <li key={c.id} className="py-2">
                <p>
                  <code>{c.flag_key}</code>{" "}
                  {t("adminFlags.logLine", {
                    target: targetLabel(t, c.scope, c.scope_value),
                    from: word(c.old_enabled),
                    to: word(c.new_enabled),
                  })}
                </p>
                <p className="text-xs text-slate-500">
                  {c.reason} · {new Date(c.changed_at).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
          {log.data.changes.length >= limit && limit < LOG_MAX && (
            <button
              type="button"
              className={`${plainButton} w-full`}
              onClick={() => setLimit((n) => Math.min(LOG_MAX, n + LOG_STEP))}
            >
              {t("adminFlags.showOlder")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
