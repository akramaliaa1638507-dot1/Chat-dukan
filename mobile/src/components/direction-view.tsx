import { useLanguage } from "@chatdukan/shared/i18n";
import type { ReactNode } from "react";
import { View } from "react-native";

/**
 * Flips layout for right-to-left languages with the `direction` style, so no app restart is
 * needed (I18nManager.forceRTL would need one). Untested on a device.
 */
export function DirectionView({ children }: { children: ReactNode }) {
  const { dir } = useLanguage();
  return <View style={{ flex: 1, direction: dir }}>{children}</View>;
}
