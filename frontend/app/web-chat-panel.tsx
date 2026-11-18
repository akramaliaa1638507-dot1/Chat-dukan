"use client";

import type { ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useSetWebChat, useWebChat } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/** The switch and the code line for the website chat (phase 21). Reading and changing need integrations.manage (the server decides). */
export function WebChatPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("integrations.manage")) return null;
  return <WebChat shop={activeShop} />;
}

function WebChat({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useWebChat(shop.id);
  const set = useSetWebChat(shop.id);
  const [understood, setUnderstood] = useState(false);
  const [copied, setCopied] = useState(false);

  if (state.isPending) return <p className="mt-6 text-sm">{t("web_chat.loading")}</p>;
  if (state.isError) return <p role="alert" className="mt-6 text-sm text-red-700">{errorMessage(state.error)}</p>;

  const { enabled, slug, can_enable } = state.data;
  // Built from where this page is open, so the line points at the same site the visitor's chat window will load from.
  const origin = window.location.origin;
  const snippet = `<script src="${origin}/widget.js" data-shop="${slug}" defer></script>`;
  const preview = `${origin}/widget/${slug}`;

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <p className="text-slate-600">{t("web_chat.intro")}</p>
      <p className="font-medium">{enabled ? t("web_chat.statusOn") : t("web_chat.statusOff")}</p>

      {enabled && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            {t("web_chat.snippetTitle")}
            <textarea readOnly value={snippet} dir="ltr" rows={3} className="rounded border border-slate-300 px-2 py-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          </label>
          <p className="text-slate-600">{t("web_chat.snippetHelp")}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={plainButton}
              onClick={() => {
                void navigator.clipboard.writeText(snippet).then(() => setCopied(true));
              }}
            >
              {t("web_chat.copy")}
            </button>
            <a href={preview} target="_blank" rel="noopener noreferrer" className={plainButton}>
              {t("web_chat.preview")}
            </a>
          </div>
          {copied && <p role="status">{t("web_chat.copied")}</p>}
        </div>
      )}

      <p className="text-slate-600">{t("web_chat.visible")}</p>
      <p className="text-slate-600">{t("web_chat.replyNote")}</p>

      {!enabled && (
        <>
          {!can_enable && <p>{t("web_chat.notReady")}</p>}
          {can_enable && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-1" />
              {t("web_chat.confirmOn")}
            </label>
          )}
          <button type="button" className={button} disabled={!can_enable || !understood || set.isPending} onClick={() => set.mutate({ enabled: true }, { onSuccess: () => setUnderstood(false) })}>
            {set.isPending ? t("web_chat.working") : t("web_chat.turnOn")}
          </button>
        </>
      )}

      {enabled && (
        <button type="button" className={plainButton} disabled={set.isPending} onClick={() => set.mutate({ enabled: false })}>
          {set.isPending ? t("web_chat.working") : t("web_chat.turnOff")}
        </button>
      )}

      {set.isError && <p role="alert" className="text-red-700">{errorMessage(set.error)}</p>}
      {set.isSuccess && <p role="status">{enabled ? t("web_chat.nowOn") : t("web_chat.nowOff")}</p>}
    </section>
  );
}
