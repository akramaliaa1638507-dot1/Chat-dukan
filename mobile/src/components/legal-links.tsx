import { Linking, Pressable, Text, View } from "react-native";

/** Phase 302: the Privacy Policy and Terms are pages of the website (English only, drafts). Nothing is shown without its address. */
export function LegalLinks() {
  const web = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/+$/, "");
  if (!web) return null;
  const open = (path: string) => () => void Linking.openURL(`${web}${path}`).catch(() => undefined);
  return (
    <View className="mt-6 flex-row flex-wrap gap-4">
      <Pressable accessibilityRole="link" onPress={open("/privacy")}>
        <Text className="text-sm text-slate-600 underline">Privacy Policy</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={open("/terms")}>
        <Text className="text-sm text-slate-600 underline">Terms and Conditions</Text>
      </Pressable>
    </View>
  );
}
