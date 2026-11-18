"use client";

import {
  IMPORT_LIMITS,
  chunkImportRows,
  labelFor,
  parseCsv,
  readTable,
  templateHeader,
  toCsvLine,
} from "@chatdukan/shared";
import type { ColumnProblem, ImportError, ImportRow, ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useCategories, useCategory, useImportBatch } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useRef, useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

interface Totals {
  products: number;
  variants: number;
  rejectedProducts: number;
  rejectedRows: number;
}
const ZERO: Totals = { products: 0, variants: 0, rejectedProducts: 0, rejectedRows: 0 };

/**
 * Bulk product import from a CSV or Excel file (web only: large file import is an agreed exception to "web and mobile").
 * The file is read in this browser; only the rows are sent, in batches. Every batch carries the same import id, so pressing
 * "Import" again after a failure continues where it stopped and never imports a batch twice.
 */
export function ImportPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("catalog.write")
  )
    return null;
  return <Importer shop={activeShop} />;
}

type Phase = "idle" | "checking" | "checked" | "importing" | "done";

function Importer({ shop }: { shop: ShopMembership }) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const batch = useImportBatch(shop.id);
  const categories = useCategories({ limit: 100 });
  const [categoryKey, setCategoryKey] = useState("general");
  const category = useCategory(categoryKey);
  const [status, setStatus] = useState<"active" | "draft">("active");
  const [fileName, setFileName] = useState<string | null>(null);
  const [source, setSource] = useState<"csv" | "xlsx">("csv");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [columnProblems, setColumnProblems] = useState<ColumnProblem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [totals, setTotals] = useState<Totals>(ZERO);
  const [errors, setErrors] = useState<ImportError[]>([]);
  const [truncated, setTruncated] = useState(false);
  const importId = useRef<string>(crypto.randomUUID());
  const nextBatch = useRef(0);
  const defs = category.data?.attributes ?? [];

  function reset() {
    setRows([]);
    setColumnProblems([]);
    setMessage(null);
    setPhase("idle");
    setTotals(ZERO);
    setErrors([]);
    setTruncated(false);
    setProgress({ done: 0, total: 0 });
    nextBatch.current = 0;
    importId.current = crypto.randomUUID();
  }

  function downloadTemplate() {
    const blob = new Blob([`\uFEFF${toCsvLine(templateHeader(defs))}\n`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `products-${categoryKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onFile(file: File | undefined) {
    reset();
    if (!file) return;
    if (file.size > IMPORT_LIMITS.maxFileBytes) return setMessage(t("import.fileTooBig"));
    try {
      const isXlsx = /\.xlsx$/i.test(file.name);
      const table = isXlsx
        ? await (await import("read-excel-file")).default(file)
        : parseCsv(await file.text());
      const read = readTable(table, defs);
      setSource(isXlsx ? "xlsx" : "csv");
      setFileName(file.name);
      setColumnProblems(read.problems);
      setRows(read.rows);
      if (read.rows.length === 0) setMessage(t("import.noRows"));
      else if (read.tooManyRows)
        setMessage(t("import.tooManyRows", { count: IMPORT_LIMITS.maxFileRows }));
    } catch {
      setMessage(t("import.readFailed"));
    }
  }

  /** Runs every batch from `from`. Returns false when a batch failed (the person can press the button again to continue). */
  async function run(dryRun: boolean, from: number): Promise<boolean> {
    const batches = chunkImportRows(rows);
    setProgress({ done: from, total: batches.length });
    for (let i = from; i < batches.length; i += 1) {
      try {
        const r = await batch.mutateAsync({
          import_id: importId.current,
          batch_no: i + 1,
          dry_run: dryRun,
          source,
          ...(fileName ? { file_name: fileName } : {}),
          category_key: categoryKey,
          status,
          rows: batches[i] as ImportRow[],
        });
        setTotals((x) => ({
          products: x.products + r.totals.products_accepted,
          variants: x.variants + r.totals.variants_accepted,
          rejectedProducts: x.rejectedProducts + r.totals.products_rejected,
          rejectedRows: x.rejectedRows + r.totals.rows_rejected,
        }));
        setErrors((x) => [...x, ...r.errors].slice(0, 200));
        if (r.errors_truncated) setTruncated(true);
        nextBatch.current = i + 1;
        setProgress({ done: i + 1, total: batches.length });
      } catch (err) {
        setMessage(errorMessage(err));
        return false;
      }
    }
    return true;
  }

  async function check() {
    setMessage(null);
    setTotals(ZERO);
    setErrors([]);
    setTruncated(false);
    setPhase("checking");
    nextBatch.current = 0;
    const ok = await run(true, 0);
    setPhase(ok ? "checked" : "idle");
  }

  async function importNow() {
    setMessage(null);
    if (phase !== "importing" || nextBatch.current === 0) {
      setTotals(ZERO);
      setErrors([]);
      setTruncated(false);
      nextBatch.current = 0;
    }
    setPhase("importing");
    const ok = await run(false, nextBatch.current);
    setPhase(ok ? "done" : "importing");
  }

  const blocked = columnProblems.length > 0 || rows.length === 0;
  const busy = phase === "checking" || batch.isPending;
  return (
    <section className="mt-6 flex max-w-2xl flex-col gap-3 text-sm">
      <p className="text-slate-600">{t("import.intro")}</p>
      <label className="flex flex-col gap-1">
        {t("import.category")}
        <select
          value={categoryKey}
          disabled={busy || phase === "importing"}
          onChange={(e) => {
            setCategoryKey(e.target.value);
            reset();
            setFileName(null);
          }}
          className={input}
        >
          {categories.data?.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {labelFor(c.labels, i18n.language, c.key)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        {t("import.status")}
        <select
          value={status}
          disabled={busy || phase === "importing"}
          onChange={(e) => setStatus(e.target.value as "active" | "draft")}
          className={input}
        >
          <option value="active">{t("products.statuses.active")}</option>
          <option value="draft">{t("products.statuses.draft")}</option>
        </select>
      </label>
      {status === "draft" && <p className="text-slate-600">{t("products.hints.draft")}</p>}
      <button
        type="button"
        onClick={downloadTemplate}
        disabled={!category.data}
        className={plainButton}
      >
        {t("import.template")}
      </button>
      <p className="text-slate-600">{t("import.hint", { currency: shop.default_currency })}</p>
      <label className="flex flex-col gap-1">
        {t("import.chooseFile")}
        <input
          type="file"
          accept=".csv,.xlsx"
          disabled={busy || phase === "importing" || !category.data}
          onChange={(e) => void onFile(e.target.files?.[0])}
          className={input}
        />
      </label>

      {columnProblems.length > 0 && (
        <div role="alert" className="rounded border border-red-300 p-3 text-red-700">
          <p className="font-medium">{t("import.columnProblems")}</p>
          <ul className="list-disc ps-5">
            {columnProblems.map((p, i) => (
              <li key={i}>
                {p.column}: {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length > 0 && columnProblems.length === 0 && (
        <p>{t("import.rowsFound", { count: rows.length })}</p>
      )}
      {message && (
        <p role="alert" className="text-red-700">
          {message}
        </p>
      )}

      {phase !== "done" && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={blocked || busy || phase === "importing"}
            onClick={() => void check()}
            className={plainButton}
          >
            {phase === "checking" ? t("import.checking") : t("import.checkFile")}
          </button>
          <button
            type="button"
            disabled={blocked || busy || (phase !== "checked" && phase !== "importing")}
            onClick={() => void importNow()}
            className={button}
          >
            {phase === "importing" && !busy && nextBatch.current > 0
              ? t("import.resume")
              : busy && phase === "importing"
                ? t("import.importing")
                : t("import.importNow")}
          </button>
        </div>
      )}
      {progress.total > 0 && (phase === "checking" || phase === "importing") && (
        <p>{t("import.progress", { done: progress.done, total: progress.total })}</p>
      )}

      {(phase === "checked" || phase === "done") && (
        <div className="rounded border border-slate-200 p-3">
          <p className="font-medium">
            {phase === "done" ? t("import.doneTitle") : t("import.checkedTitle")}
          </p>
          <p>
            {t("import.resultAccepted", { products: totals.products, variants: totals.variants })}
          </p>
          {totals.rejectedProducts > 0 && (
            <p className="text-red-700">
              {t("import.resultRejected", {
                products: totals.rejectedProducts,
                rows: totals.rejectedRows,
              })}
            </p>
          )}
          {totals.rejectedProducts > 0 && phase === "checked" && (
            <p className="text-slate-600">{t("import.rejectedNote")}</p>
          )}
        </div>
      )}
      {errors.length > 0 && (
        <div className="overflow-x-auto">
          <p className="font-medium">{t("import.errorsTitle")}</p>
          <table className="w-full border-collapse text-start">
            <thead>
              <tr>
                <th className="border-b p-1 text-start">{t("import.rowLabel")}</th>
                <th className="border-b p-1 text-start">{t("import.columnLabel")}</th>
                <th className="border-b p-1 text-start">{t("import.problemLabel")}</th>
              </tr>
            </thead>
            <tbody>
              {errors.map((e, i) => (
                <tr key={i}>
                  <td className="border-b p-1">{e.row}</td>
                  <td className="border-b p-1">{e.column ?? ""}</td>
                  <td className="border-b p-1">{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(truncated || errors.length >= 200) && (
            <p className="text-slate-600">{t("import.truncated")}</p>
          )}
        </div>
      )}
      {phase === "done" && (
        <div className="flex gap-2">
          <a href="/dashboard/products" className={button}>
            {t("import.backToProducts")}
          </a>
          <button
            type="button"
            onClick={() => {
              reset();
              setFileName(null);
            }}
            className={plainButton}
          >
            {t("import.again")}
          </button>
        </div>
      )}
    </section>
  );
}
