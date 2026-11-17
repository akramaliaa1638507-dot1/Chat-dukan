import "../global.css";

import { detectUiLanguage } from "@chatdukan/shared";
import {
  ActiveShopProvider,
  ApiClientProvider,
  AuthProvider,
  RealtimeProvider,
} from "@chatdukan/shared/hooks";
import { I18nProvider } from "@chatdukan/shared/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getLocales } from "expo-localization";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { activeShopStorage } from "../src/active-shop-storage";
import { apiClient } from "../src/api";
import { supabaseRealtimeAdapter } from "../src/realtime";
import { supabaseAuthAdapter } from "../src/supabase-auth";
import { DirectionView } from "../src/components/direction-view";

// The device language is only a suggestion for the UI language (brief 3.1).
const suggestedLanguage = detectUiLanguage(getLocales().map((l) => l.languageTag));

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>
        <AuthProvider adapter={supabaseAuthAdapter}>
          <I18nProvider initialLanguage={suggestedLanguage}>
            <StatusBar style="auto" />
            <RealtimeProvider adapter={supabaseRealtimeAdapter}>
              <ActiveShopProvider storage={activeShopStorage}>
                <DirectionView>
                  <Stack screenOptions={{ headerShown: false }} />
                </DirectionView>
              </ActiveShopProvider>
            </RealtimeProvider>
          </I18nProvider>
        </AuthProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  );
}
