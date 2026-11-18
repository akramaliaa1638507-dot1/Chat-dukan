"use client";

import type { ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useConnectWhatsApp, useWhatsAppConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useRef, useState } from "react";

interface FbLoginResponse {
  authResponse?: { code?: string } | null;
}
interface FbSdk {
  init(options: {
    appId: string;
    autoLogAppEvents: boolean;
    xfbml: boolean;
    version: string;
  }): void;
  login(callback: (response: FbLoginResponse) => void, options: Record<string, unknown>): void;
}
declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";

let sdkPromise: Promise<FbSdk> | null = null;

/** Loads Facebook's JavaScript SDK once (the sign-up window of Meta's Embedded Signup needs it). */
function loadSdk(appId: string, version: string): Promise<FbSdk> {
  sdkPromise ??= new Promise<FbSdk>((resolve, reject) => {
    window.fbAsyncInit = () => {
      const fb = window.FB;
      if (!fb) return reject(new Error("sdk missing"));
      fb.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(fb);
    };
    const script = document.createElement("script");
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error("sdk failed"));
    };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

const fromFacebook = (origin: string): boolean => {
  try {
    const host = new URL(origin).hostname;
    return host === "facebook.com" || host.endsWith(".facebook.com");
  } catch {
    return false;
  }
};

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Connect a WhatsApp number with Meta's Embedded Signup (phase 22B). Reading and connecting need integrations.manage (the server decides).
 * Meta's window gives two things: a one-time `code` (the login callback) and the two ids (a message event from facebook.com). Both are
 * sent to our server, which checks the ids against what the code really reaches. Nothing secret is kept in the browser.
 */
export function WhatsAppPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("integrations.manage")) return null;
  return <WhatsApp shop={activeShop} />;
}

function WhatsApp({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useWhatsAppConnection(shop.id);
  const connect = useConnectWhatsApp(shop.id);
  const [problem, setProblem] = useState<"cancelled" | "sdk" | "other" | null>(null);
  const [opening, setOpening] = useState(false);
  const ids = useRef<{ wabaId: string; phoneNumberId: string } | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!fromFacebook(event.origin) || typeof event.data !== "string") return;
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          event?: string;
          data?: { phone_number_id?: unknown; waba_id?: unknown };
        };
        if (data.type !== "WA_EMBEDDED_SIGNUP" || data.event !== "FINISH") return;
        const { phone_number_id, waba_id } = data.data ?? {};
        if (typeof phone_number_id === "string" && typeof waba_id === "string")
          ids.current = { wabaId: waba_id, phoneNumberId: phone_number_id };
      } catch {
        // Not a message of ours.
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (state.isPending) return <p className="mt-6 text-sm">{t("whatsapp.loading")}</p>;
  if (state.isError)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(state.error)}
      </p>
    );

  const { configured, signup, accounts } = state.data;

  const finish = async (code: string) => {
    // The ids arrive as a message from Meta's window, usually just before or after the login callback: wait a little for them.
    for (let i = 0; i < 20 && !ids.current; i += 1) await wait(250);
    const found = ids.current;
    ids.current = null;
    setOpening(false);
    if (!found) return setProblem("other");
    connect.mutate({ code, waba_id: found.wabaId, phone_number_id: found.phoneNumberId });
  };

  const launch = async () => {
    if (!signup) return;
    setProblem(null);
    setOpening(true);
    ids.current = null;
    let fb: FbSdk;
    try {
      fb = await loadSdk(signup.app_id, signup.graph_version);
    } catch {
      setOpening(false);
      return setProblem("sdk");
    }
    fb.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          setOpening(false);
          setProblem("cancelled");
          return;
        }
        void finish(code);
      },
      {
        config_id: signup.config_id,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, sessionInfoVersion: 3 },
      },
    );
  };

  const busy = opening || connect.isPending;

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <p className="text-slate-600">{t("whatsapp.intro")}</p>
      <p className="text-slate-600">{t("whatsapp.receiveOnly")}</p>

      {accounts.length === 0 ? (
        <p className="font-medium">{t("whatsapp.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {accounts.map((a) => (
            <li key={a.id} className="rounded border border-slate-200 p-3">
              <p className="font-medium" dir="ltr">
                {a.phone ?? a.id}
              </p>
              {a.name && <p className="text-slate-600">{a.name}</p>}
              <p
                className={
                  a.status === "connected"
                    ? "text-green-700"
                    : a.status === "error"
                      ? "text-red-700"
                      : "text-slate-600"
                }
              >
                {t(`whatsapp.status.${a.status}`)}
              </p>
            </li>
          ))}
        </ul>
      )}

      {!configured ? (
        <p>{t("whatsapp.notConfigured")}</p>
      ) : (
        <button type="button" className={button} disabled={busy} onClick={() => void launch()}>
          {busy
            ? t("whatsapp.connecting")
            : accounts.length === 0
              ? t("whatsapp.connect")
              : t("whatsapp.connectAnother")}
        </button>
      )}

      {problem === "cancelled" && <p role="status">{t("whatsapp.cancelled")}</p>}
      {problem === "sdk" && (
        <p role="alert" className="text-red-700">
          {t("whatsapp.sdkFailed")}
        </p>
      )}
      {problem === "other" && (
        <p role="alert" className="text-red-700">
          {t("whatsapp.problem")}
        </p>
      )}
      {connect.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(connect.error)}
        </p>
      )}
    </section>
  );
}
