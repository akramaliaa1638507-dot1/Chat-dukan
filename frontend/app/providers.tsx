"use client";

import { createApiClient } from "@chatdukan/shared";
import { ActiveShopProvider, ApiClientProvider, AuthProvider, RealtimeProvider } from "@chatdukan/shared/hooks";
import { I18nProvider } from "@chatdukan/shared/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { activeShopStorage } from "../lib/active-shop-storage";
import { supabaseRealtimeAdapter } from "../lib/realtime";
import { supabaseAuthAdapter } from "../lib/supabase-auth";
import { DocumentDirection } from "./document-direction";

const apiClient = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  getAccessToken: () => supabaseAuthAdapter.getAccessToken(),
});

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>
        <AuthProvider adapter={supabaseAuthAdapter}>
          {/* The server always renders English first; the browser language is only a suggestion applied after load. */}
          <I18nProvider initialLanguage="en">
            <DocumentDirection />
            <RealtimeProvider adapter={supabaseRealtimeAdapter}>
              <ActiveShopProvider storage={activeShopStorage}>{children}</ActiveShopProvider>
            </RealtimeProvider>
          </I18nProvider>
        </AuthProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  );
}
