"use client";

import {
  ApiError,
  WEB_CHAT_LIMITS,
  createApiClient,
  getPublicChatConfig,
  getPublicChatMessages,
  sendPublicChatMessage,
  startPublicChatSession,
} from "@chatdukan/shared";
import type { VisitorMessage } from "@chatdukan/shared";
import { I18nProvider, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const POLL_MS = 4000;
const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

// The visitor token lives in this window's own storage (the chat runs in an iframe from the ChatDukan address, so the merchant's
// page cannot read it). Storage can be blocked inside a third-party frame: then the token stays in memory and a reload starts a new visitor.
const storageKey = (slug: string) => `chatdukan_chat_${slug}`;
function readToken(slug: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(slug));
  } catch {
    return null;
  }
}
function saveToken(slug: string, token: string): void {
  try {
    window.localStorage.setItem(storageKey(slug), token);
  } catch {
    // Blocked storage: the token only lives in memory.
  }
}
function forgetToken(slug: string): void {
  try {
    window.localStorage.removeItem(storageKey(slug));
  } catch {
    // Nothing to forget.
  }
}

/**
 * The website chat window of one shop for a visitor with no account (docs/02 section 39). It has its own language and its own API client
 * (the visitor token is the only credential). Everything shown comes from the allow list answers of the API and is rendered as plain
 * text, never as markup. It polls for replies every few seconds while it is visible.
 */
export function WidgetChat({ slug }: { slug: string }) {
  return (
    <I18nProvider initialLanguage="en">
      <Chat slug={slug} />
    </I18nProvider>
  );
}

function Chat({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const { language, dir, setLanguage } = useLanguage();
  const tokenRef = useRef<string | null>(null);
  const api = useMemo(
    () => createApiClient({ baseUrl, getAccessToken: () => tokenRef.current }),
    [],
  );
  const [phase, setPhase] = useState<"loading" | "ready" | "unavailable">("loading");
  const [shopName, setShopName] = useState("");
  const [messages, setMessages] = useState<VisitorMessage[]>([]);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<"failed" | "tooFast" | null>(null);
  // One id per message the visitor is trying to send: a retry sends the SAME id, so the shop receives it once.
  const pendingId = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
  }, [language, dir]);

  const ensureSession = useCallback(
    async (fresh: boolean) => {
      if (fresh) {
        forgetToken(slug);
        tokenRef.current = null;
      }
      if (tokenRef.current) return;
      const stored = readToken(slug);
      if (stored) {
        tokenRef.current = stored;
        return;
      }
      const session = await startPublicChatSession(api, slug);
      tokenRef.current = session.token;
      saveToken(slug, session.token);
    },
    [api, slug],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const config = await getPublicChatConfig(api, slug);
        if (cancelled) return;
        setShopName(config.shop.name);
        setLanguage(config.shop.language);
        await ensureSession(false);
        if (!cancelled) setPhase("ready");
      } catch {
        // An unknown slug, a chat that is off and a network problem look the same here: one calm text.
        if (!cancelled) setPhase("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, slug, ensureSession, setLanguage]);

  const refresh = useCallback(async () => {
    try {
      const result = await getPublicChatMessages(api, slug);
      setMessages(result.messages);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        // The session is no longer valid (the secret changed, or the token was damaged): start a new visitor.
        setMessages([]);
        try {
          await ensureSession(true);
        } catch {
          setPhase("unavailable");
        }
      } else if (e instanceof ApiError && e.status === 404) {
        setPhase("unavailable");
      }
      // Any other problem (network): keep what is on screen and try again at the next poll.
    }
  }, [api, slug, ensureSession]);

  useEffect(() => {
    if (phase !== "ready") return;
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [phase, refresh]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function submit() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    const id = pendingId.current ?? crypto.randomUUID();
    pendingId.current = id;
    const first = messages.length === 0 && name.trim() !== "";
    const attempt = () =>
      sendPublicChatMessage(api, slug, {
        text: body,
        client_message_id: id,
        ...(first ? { name: name.trim().slice(0, WEB_CHAT_LIMITS.maxNameLength) } : {}),
      });
    try {
      try {
        await attempt();
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) throw e;
        await ensureSession(true);
        await attempt();
      }
      pendingId.current = null;
      setText("");
      await refresh();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? "tooFast" : "failed");
    } finally {
      setSending(false);
    }
  }

  const close = () => window.parent.postMessage({ type: "chatdukan:close" }, "*");

  if (phase === "loading") return <p className="p-4 text-sm">{t("widget.loading")}</p>;
  if (phase === "unavailable") return <p className="p-4 text-sm">{t("widget.unavailable")}</p>;

  return (
    <main className="flex h-screen flex-col bg-white text-sm text-slate-900">
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
        <h1 className="truncate font-semibold">{shopName || t("widget.title")}</h1>
        <button
          type="button"
          onClick={close}
          aria-label={t("widget.close")}
          className="rounded px-2 py-1 text-slate-600"
        >
          ×
        </button>
      </header>

      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3" aria-live="polite">
        {messages.length === 0 && <p className="text-slate-600">{t("widget.empty")}</p>}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`max-w-[85%] rounded px-3 py-2 ${m.from === "visitor" ? "self-end bg-slate-900 text-white" : "self-start bg-slate-100"}`}
          >
            <p className="text-xs opacity-70">
              {t(m.from === "visitor" ? "widget.you" : "widget.shop")}
            </p>
            <p className="whitespace-pre-wrap break-words">{m.text}</p>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="flex flex-col gap-2 border-t border-slate-200 p-3">
        {messages.length === 0 && (
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={WEB_CHAT_LIMITS.maxNameLength}
            placeholder={t("widget.name")}
            aria-label={t("widget.name")}
            className="rounded border border-slate-300 px-2 py-1"
          />
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          maxLength={WEB_CHAT_LIMITS.maxTextLength}
          rows={2}
          placeholder={t("widget.placeholder")}
          aria-label={t("widget.placeholder")}
          className="resize-none rounded border border-slate-300 px-2 py-1"
        />
        {error && (
          <p role="alert" className="text-red-700">
            {t(error === "tooFast" ? "widget.tooFast" : "widget.failed")}
          </p>
        )}
        <button
          type="button"
          onClick={() => void submit()}
          disabled={sending || text.trim() === ""}
          className="self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
        >
          {sending ? t("widget.sending") : t("widget.send")}
        </button>
        <p className="text-xs text-slate-500">{t("widget.privacy")}</p>
      </div>
    </main>
  );
}
