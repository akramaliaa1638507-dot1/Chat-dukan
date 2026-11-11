import { createContext, createElement, useContext } from "react";
import type { ReactNode } from "react";
import type { ApiClient } from "../api/client.js";

const ApiClientContext = createContext<ApiClient | null>(null);

export function ApiClientProvider(props: { client: ApiClient; children: ReactNode }) {
  return createElement(ApiClientContext.Provider, { value: props.client }, props.children);
}

export function useApiClient(): ApiClient {
  const client = useContext(ApiClientContext);
  if (!client) throw new Error("useApiClient must be used inside ApiClientProvider");
  return client;
}
