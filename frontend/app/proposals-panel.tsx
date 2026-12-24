"use client";

import type { ProposalItem, ShopMembership } from "@chatdukan/shared";
import {
  canDecideProposals,
  failureReasonKey,
  inputLines,
  minorToText,
  splitProposals,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useDecideProposal,
  useProposals,
  useProposalsRealtime,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/**
 * The approval inbox of the active shop (phase 87, web): the actions the AI asked to take and a person has to approve. Needs ai.use to see it;
 * approving and rejecting need ai.approve (the server decides again on every call, and for approving it also checks the permission of the action
 * itself). Every text, including the summary and the input, is shown as text. Approving asks first, because the action then runs. The list keeps
 * itself fresh through the live channel of the shop's proposals (phase 86) and asks again by itself when that channel is down.
 */
export function ProposalsPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.use")) return null;
  return <Proposals shop={activeShop} />;
}

function Proposals({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const canDecide = canDecideProposals(shop.permissions);
  useProposalsRealtime(shop.id, true);
  const list = useProposals(shop.id);
  const decide = useDecideProposal(shop.id);
  const [askId, setAskId] = useState<string | null>(null);

  if (list.isPending) return <p className="mt-6 text-sm">{t("aiProposals.loading")}</p>;
  if (list.error)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(list.error)}
      </p>
    );

  const { waiting, history } = splitProposals(list.data.items);
  const date = (iso: string) => new Date(iso).toLocaleString();

  const details = (p: ProposalItem) => {
    const lines = inputLines(p.input);
    return (
      <details className="text-slate-600">
        <summary className="cursor-pointer">{t("aiProposals.details")}</summary>
        <p className="break-all text-xs text-slate-500">{p.tool_key}</p>
        {lines.length > 0 && (
          <dl className="mt-1 space-y-0.5">
            {lines.map((l) => (
              <div key={l.name} className="flex gap-2">
                <dt className="font-medium">{l.name}</dt>
                <dd className="break-all">{l.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </details>
    );
  };

  return (
    <section className="mt-8 space-y-4 text-sm">
      <h2 className="text-lg font-semibold">{t("aiProposals.title")}</h2>
      <p className="text-slate-600">{t("aiProposals.note")}</p>

      <h3 className="font-semibold">{t("aiProposals.waitingTitle")}</h3>
      {waiting.length === 0 ? (
        <p className="text-slate-600">{t("aiProposals.emptyWaiting")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded border border-slate-200">
          {waiting.map((p) => (
            <li key={p.id} className="space-y-2 px-3 py-2">
              <p className="whitespace-pre-wrap break-words font-medium">{p.summary}</p>
              <PriceChangeLine p={p} />
              {details(p)}
              <p className="text-slate-500">
                {t("aiProposals.asked", { date: date(p.created_at) })}
              </p>
              <p className="text-amber-700">
                {t("aiProposals.expires", { date: date(p.expires_at) })}
              </p>
              {canDecide && askId !== p.id && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={button}
                    disabled={decide.isPending}
                    onClick={() => setAskId(p.id)}
                  >
                    {t("aiProposals.approve")}
                  </button>
                  <button
                    type="button"
                    className={plainButton}
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ proposalId: p.id, decision: "reject" })}
                  >
                    {t("aiProposals.reject")}
                  </button>
                </div>
              )}
              {canDecide && askId === p.id && (
                <div role="alert" className="space-y-2">
                  <p>{t("aiProposals.approveAsk")}</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={decide.isPending}
                      onClick={() =>
                        decide.mutate(
                          { proposalId: p.id, decision: "approve" },
                          { onSettled: () => setAskId(null) },
                        )
                      }
                    >
                      {decide.isPending
                        ? t("aiProposals.working")
                        : t("aiProposals.approveConfirm")}
                    </button>
                    <button
                      type="button"
                      className={plainButton}
                      disabled={decide.isPending}
                      onClick={() => setAskId(null)}
                    >
                      {t("aiProposals.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canDecide && waiting.length > 0 && (
        <p className="text-slate-600">{t("aiProposals.readOnly")}</p>
      )}
      {decide.error && (
        <p role="alert" className="text-red-700">
          {errorMessage(decide.error)}
        </p>
      )}

      <h3 className="font-semibold">{t("aiProposals.historyTitle")}</h3>
      {history.length === 0 ? (
        <p className="text-slate-600">{t("aiProposals.emptyHistory")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded border border-slate-200">
          {history.map((p) => (
            <li key={p.id} className="space-y-1 px-3 py-2">
              <p className="whitespace-pre-wrap break-words">{p.summary}</p>
              <p className="font-medium">
                {t(`aiProposals.status.${p.status === "proposed" ? "expired" : p.status}`)}
              </p>
              {p.status === "failed" && (
                <p className="text-red-700">
                  {t(`aiProposals.reasons.${failureReasonKey(p.status_reason)}`)}
                </p>
              )}
              {(p.status === "expired" || p.status === "proposed") && (
                <p className="text-slate-600">{t("aiProposals.expiredNote")}</p>
              )}
              {details(p)}
              <p className="text-slate-500">
                {t("aiProposals.asked", { date: date(p.created_at) })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Phase 145: for a price change, the product and variant names and the price (old, when it is still known, then new), as plain text. The names are written by the shop; they are never shown as markup. */
function PriceChangeLine({ p }: { p: ProposalItem }) {
  const c = p.price_change;
  if (!c) return null;
  const show = (m: number): string =>
    c.currency ? `${minorToText(m, c.currency)} ${c.currency}` : String(m);
  return (
    <p className="break-words">
      {c.product_name} · {c.variant_name}:{" "}
      {c.old_price_minor !== null ? `${show(c.old_price_minor)} → ` : ""}
      <span className="font-medium">{show(c.new_price_minor)}</span>
    </p>
  );
}
