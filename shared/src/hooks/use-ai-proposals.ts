import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { decideProposal, listProposals } from "../api/ai-proposals-endpoints.js";
import { proposalsTopic } from "../realtime/adapter.js";
import {
  INBOX_LIVE_SAFETY_MS,
  INBOX_REFRESH_MS,
  isLive,
  liveKey,
  setLive,
} from "../realtime/live-status.js";
import { SIGNAL_DELAY_MS } from "../realtime/batcher.js";
import type { ProposalDecision } from "../schemas/ai-proposals.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";
import { useRealtimeAdapter } from "./realtime-context.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "ai-proposals"] as const;

/** The live status of the proposals channel is kept apart from the inbox channel: they connect and fail on their own. */
const liveId = (userId: string, shopId: string): string => `${liveKey(userId, shopId)}:proposals`;
const refreshMs = (userId: string | null, shopId: string | null): number =>
  userId !== null && shopId !== null && isLive(liveId(userId, shopId))
    ? INBOX_LIVE_SAFETY_MS
    : INBOX_REFRESH_MS;

/** The proposals of the active shop (phase 87). Needs ai.use. Asks again every 15 seconds, or every 60 while the live channel is connected. */
export function useProposals(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: root(user?.id ?? null, shopId),
    queryFn: () => listProposals(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
    refetchInterval: () => refreshMs(user?.id ?? null, shopId),
  });
}

/** Approve, reject or cancel one proposal. Whatever the answer, the list is asked for again (the state may have changed under the person). */
export function useDecideProposal(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) });
  return useMutation({
    mutationFn: (v: { proposalId: string; decision: ProposalDecision }) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : decideProposal(client, shopId, v.proposalId, v.decision),
    onSettled: invalidate,
  });
}

/**
 * Keeps the proposal list fresh while the approval inbox is open (phase 87; the phone does the same in phase 88). `enabled` is true only with
 * ai.use: the server refuses the channel to anyone else. A signal holds a kind and an id, never data: it makes the list ask the API again after a
 * short wait that joins signals arriving together. After a reconnect the list is asked once more (signals may have been missed while down).
 */
export function useProposalsRealtime(shopId: string | null, enabled: boolean): void {
  const adapter = useRealtimeAdapter();
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!adapter || !enabled || shopId === null || userId === null || status !== "signedIn") return;
    const key = liveId(userId, shopId);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = () => {
      timer = null;
      void queryClient.invalidateQueries({ queryKey: root(userId, shopId) });
    };
    const later = () => {
      if (timer === null) timer = setTimeout(ask, SIGNAL_DELAY_MS);
    };
    const stop = adapter.subscribe(proposalsTopic(shopId), {
      // Whatever arrives (even a signal that does not look right) only makes the list ask the API again: the signal is never the data.
      onSignal: () => later(),
      onStatus: (s) => {
        if (s === "live") {
          if (!isLive(key)) {
            setLive(key, true);
            if (timer !== null) clearTimeout(timer);
            ask();
          }
        } else {
          setLive(key, false);
        }
      },
    });
    return () => {
      stop();
      if (timer !== null) clearTimeout(timer);
      setLive(key, false);
    };
  }, [adapter, enabled, shopId, userId, status, queryClient]);
}
