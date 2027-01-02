"use client";

import { createApiClient, ApiError } from "@chatdukan/shared";
import { ActiveShopProvider, ApiClientProvider, AuthProvider, RealtimeProvider } from "@chatdukan/shared/hooks";
import { I18nProvider } from "@chatdukan/shared/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { activeShopStorage } from "../lib/active-shop-storage";
import { supabaseRealtimeAdapter } from "../lib/realtime";
import { supabaseAuthAdapter } from "../lib/supabase-auth";
import { ClientErrorReporting } from "./client-error-reporting";
import { DocumentDirection } from "./document-direction";

const apiClient = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  getAccessToken: () => supabaseAuthAdapter.getAccessToken(),
});

/** Phase 295: a refusal (4xx) will not change by asking again, and the default waits (1 s, 2 s, 4 s) made screens hang. */
const retryServerFaults = (failures: number, error: Error) => !(error instanceof ApiError && error.status < 500) && failures < 2;

export function Providers({ children }: { children: ReactNode }) {
  // Phase 290: a screen opened again within 30 seconds shows what it already has, without asking the server again.
  // Changes made here and live signals still refresh at once (they invalidate the data).
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: 15 * 60_000, retry: retryServerFaults } } }));
  const pathname = usePathname();
  // The website chat window (phase 21) runs inside a merchant's page for a visitor who has no account. It brings its own language
  // and API client, and must not start the sign-in machinery (storage is often blocked inside a third-party frame).
  if (pathname?.startsWith("/widget/")) return <>{children}</>;
  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>
        <AuthProvider adapter={supabaseAuthAdapter}>
          <ClientErrorReporting />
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
