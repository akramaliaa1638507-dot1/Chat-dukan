import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { inboxTopic } from "../realtime/adapter.js";
import { SIGNAL_DELAY_MS, createSignalBatcher } from "../realtime/batcher.js";
import { isLive, liveKey, setLive } from "../realtime/live-status.js";
import { useAuth } from "./auth-provider.js";
import { conversationsRoot } from "./use-conversations.js";
import { customersRoot } from "./use-customers.js";
import { useRealtimeAdapter } from "./realtime-context.js";

/**
 * Keeps the inbox and customer screens fresh while a shop is open (phase 20). Call it once per shop in the frame of the dashboard (web)
 * or in the shell (mobile). `enabled` is true only when the person has conversations.read: the server refuses the channel to anyone
 * else, so subscribing would only fail. A signal never carries data: it makes the matching lists ask the API again, after a short wait
 * that joins the two signals of one message into one request. After a reconnect everything is asked again once (signals may have
 * been missed while the connection was down). Without an adapter, or while down, the screens poll as in phase 19.
 */
export function useInboxRealtime(shopId: string | null, enabled: boolean): void {
  const adapter = useRealtimeAdapter();
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!adapter || !enabled || shopId === null || userId === null || status !== "signedIn") return;
    const key = liveKey(userId, shopId);
    const batcher = createSignalBatcher(SIGNAL_DELAY_MS, (targets) => {
      if (targets.has("conversations"))
        void queryClient.invalidateQueries({ queryKey: conversationsRoot(userId, shopId) });
      if (targets.has("customers"))
        void queryClient.invalidateQueries({ queryKey: customersRoot(userId, shopId) });
    });
    const stop = adapter.subscribe(inboxTopic(shopId), {
      onSignal: (payload) => batcher.push(payload),
      onStatus: (s) => {
        if (s === "live") {
          if (!isLive(key)) {
            setLive(key, true);
            batcher.flushAll();
          }
        } else {
          setLive(key, false);
        }
      },
    });
    return () => {
      stop();
      batcher.cancel();
      setLive(key, false);
    };
  }, [adapter, enabled, shopId, userId, status, queryClient]);
}
