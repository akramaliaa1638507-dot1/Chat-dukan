import "../global.css";

import { ApiError, detectUiLanguage } from "@chatdukan/shared";
import { ActiveShopProvider, ApiClientProvider, AuthProvider, RealtimeProvider } from "@chatdukan/shared/hooks";
import { I18nProvider } from "@chatdukan/shared/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getLocales } from "expo-localization";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "nativewind";
import { useState } from "react";
import { activeShopStorage } from "../src/active-shop-storage";
import { apiClient } from "../src/api";
import { supabaseRealtimeAdapter } from "../src/realtime";
import { supabaseAuthAdapter } from "../src/supabase-auth";
import { useThemeStart } from "../src/theme";
import { ClientErrorReporting } from "../src/components/client-error-reporting";
import { DirectionView } from "../src/components/direction-view";

/** expo-router shows this instead of a screen that crashed (phase 257). */
export { ErrorScreen as ErrorBoundary } from "../src/components/error-screen";

// The device language is only a suggestion for the UI language (brief 3.1).
const suggestedLanguage = detectUiLanguage(getLocales().map((l) => l.languageTag));

/** Phase 301, as on the website: a refusal (4xx) will not change by asking again. */
const retryServerFaults = (failures: number, error: Error) => !(error instanceof ApiError && error.status < 500) && failures < 2;

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: 15 * 60_000, retry: retryServerFaults } } }));
  useThemeStart();
  const dark = useColorScheme().colorScheme === "dark";
  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>
        <AuthProvider adapter={supabaseAuthAdapter}>
          <ClientErrorReporting />
          <I18nProvider initialLanguage={suggestedLanguage}>
            <StatusBar style={dark ? "light" : "dark"} />
            <RealtimeProvider adapter={supabaseRealtimeAdapter}>
              <ActiveShopProvider storage={activeShopStorage}>
                <DirectionView>
                  <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: dark ? "#000000" : "#ffffff" } }} />
                </DirectionView>
              </ActiveShopProvider>
            </RealtimeProvider>
          </I18nProvider>
        </AuthProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  );
}
