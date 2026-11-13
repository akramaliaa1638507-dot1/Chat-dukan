import { createContext, createElement, useContext } from "react";
import type { ReactNode } from "react";
import type { RealtimeAdapter } from "../realtime/adapter.js";

const RealtimeContext = createContext<RealtimeAdapter | null>(null);

/** Optional: without it the inbox keeps polling every 15 seconds, exactly as in phase 19. */
export function RealtimeProvider(props: { adapter: RealtimeAdapter; children: ReactNode }) {
  return createElement(RealtimeContext.Provider, { value: props.adapter }, props.children);
}

export function useRealtimeAdapter(): RealtimeAdapter | null {
  return useContext(RealtimeContext);
}
