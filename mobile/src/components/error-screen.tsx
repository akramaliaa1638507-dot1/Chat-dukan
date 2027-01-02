import { clientErrorReporting } from "@chatdukan/shared";
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";

/** Phase 257. Both languages are written here: this screen must work even when the translation setup is what broke. */
export function ErrorScreen({ error, retry }: { error: Error; retry: () => unknown }) {
  useEffect(() => clientErrorReporting.report(error), [error]);
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-white p-8">
      <Text className="font-semibold text-slate-900">Something went wrong.</Text>
      <Text className="text-slate-900">کچھ غلط ہو گیا۔</Text>
      <Pressable accessibilityRole="button" className="min-h-11 justify-center rounded border border-slate-300 px-4" onPress={() => void retry()}>
        <Text className="text-slate-900">Try again / دوبارہ کوشش کریں</Text>
      </Pressable>
    </View>
  );
}
