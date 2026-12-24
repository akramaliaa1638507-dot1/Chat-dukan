import type { RealtimeAdapter } from "@chatdukan/shared";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { getSupabaseClient } from "./supabase-auth";

/**
 * Connects the inbox signals (phase 20) to Supabase Realtime. The channel is PRIVATE: the database lets only a member of the shop who
 * has conversations.read listen (policy on realtime.messages, migration 18), and no client can send. The signal holds a kind and an id
 * only; the screens ask the API for the data. If anything fails the adapter reports "down" and the screens keep polling.
 */
export const supabaseRealtimeAdapter: RealtimeAdapter = {
  subscribe(topic, { onSignal, onStatus }) {
    let stopped = false;
    let channel: RealtimeChannel | null = null;
    void (async () => {
      try {
        const sb = getSupabaseClient();
        // A private channel needs the signed-in person's token; supabase-js keeps it fresh after this.
        await sb.realtime.setAuth();
        if (stopped) return;
        channel = sb
          .channel(topic, { config: { private: true } })
          .on("broadcast", { event: "changed" }, (message: { payload?: unknown }) =>
            onSignal(message.payload),
          )
          .subscribe((status: string) => onStatus(status === "SUBSCRIBED" ? "live" : "down"));
      } catch {
        onStatus("down");
      }
    })();
    return () => {
      stopped = true;
      if (channel) {
        try {
          void getSupabaseClient().removeChannel(channel);
        } catch {
          // Nothing to clean up when the client is gone.
        }
      }
    };
  },
};
