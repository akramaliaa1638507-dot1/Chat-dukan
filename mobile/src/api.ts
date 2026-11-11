import { createApiClient } from "@chatdukan/shared";
import { supabaseAuthAdapter } from "./supabase-auth";

// EXPO_PUBLIC_* values are bundled into the app: never put secrets here. Keep the dot form process.env.EXPO_PUBLIC_X: bracket form is not replaced at build time.
// A physical phone cannot reach "localhost" on your computer; use a deployed URL or your computer's LAN address.
export const apiClient = createApiClient({
  baseUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3001",
  getAccessToken: () => supabaseAuthAdapter.getAccessToken(),
});
