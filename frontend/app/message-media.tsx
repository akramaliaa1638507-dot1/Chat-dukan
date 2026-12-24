"use client";

import type { Message } from "@chatdukan/shared";
import { useMessageMediaLink } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/**
 * The file of one customer message (phase 22F-3). Nothing is loaded until the member presses Show: a short-lived link is asked from the
 * server (conversations.read, the server decides), then the file is shown by the browser's own player. The link works for 5 minutes;
 * Hide forgets it and Show asks for a new one. A file that was erased or expired answers "no longer available". Customer files are
 * untrusted: they are never put into the page as markup, a document is only a link (the link makes the browser save it).
 */
export function MessageMedia({
  shopId,
  conversationId,
  message,
}: {
  shopId: string;
  conversationId: string;
  message: Message;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const link = useMessageMediaLink(shopId, conversationId);
  const media = message.media;
  if (!media) return null;
  const label = t(`conversations.media.${media.kind}`);
  const file = link.data;
  return (
    <div className="flex flex-col gap-1">
      {file && <Viewer kind={media.kind} url={file.url} label={label} />}
      {file ? (
        <button type="button" onClick={() => link.reset()} className={plainButton}>
          {t("conversations.mediaView.hide")}
        </button>
      ) : (
        <button
          type="button"
          disabled={link.isPending}
          onClick={() => link.mutate(message.id)}
          className={plainButton}
        >
          {link.isPending
            ? t("conversations.mediaView.loading")
            : t("conversations.mediaView.show")}
        </button>
      )}
      {link.isError && (
        <span role="alert" className="text-xs text-red-700">
          {errorMessage(link.error)}
        </span>
      )}
    </div>
  );
}

function Viewer({ kind, url, label }: { kind: string; url: string; label: string }) {
  const { t } = useTranslation();
  if (kind === "image" || kind === "sticker")
    return (
      <img
        src={url}
        alt={label}
        referrerPolicy="no-referrer"
        className="max-h-64 max-w-full rounded object-contain"
      />
    );
  if (kind === "audio") return <audio controls preload="none" src={url} className="max-w-full" />;
  if (kind === "video")
    return <video controls preload="metadata" src={url} className="max-h-64 max-w-full rounded" />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
      {t("conversations.mediaView.open")}
    </a>
  );
}
