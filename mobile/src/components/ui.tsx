import { Pressable, Text, View } from "react-native";

/** Small building blocks of the inbox and customer screens (phase 19C). Older panels keep their own copies; they are not refactored. */
export const inputClass = "rounded border border-slate-300 px-2 py-2 text-sm text-slate-900";

export function Btn({
  label,
  onPress,
  busy,
  primary,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      className={`self-start rounded px-3 py-2 ${primary ? "bg-slate-900" : "border border-slate-300"}`}
      style={{ opacity: busy ? 0.5 : 1 }}
    >
      <Text className={`text-sm ${primary ? "text-white" : "text-slate-900"}`}>{label}</Text>
    </Pressable>
  );
}

/** A row of options where exactly one is chosen (a phone has no dropdown that fits a form well). */
export function Choice({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label?: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <View className="gap-1">
      {label ? <Text className="text-sm text-slate-700">{label}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected, disabled: disabled === true }}
              disabled={disabled}
              onPress={() => onChange(o.value)}
              className={`rounded border px-3 py-2 ${selected ? "border-slate-900 bg-slate-900" : "border-slate-300"}`}
              style={{ opacity: disabled ? 0.5 : 1 }}
            >
              <Text className={`text-sm ${selected ? "text-white" : "text-slate-900"}`}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      className="flex-row items-center gap-2"
    >
      <Text className="text-sm text-slate-900">{checked ? "☑" : "☐"}</Text>
      <Text className="text-sm text-slate-900">{label}</Text>
    </Pressable>
  );
}

export function ErrorText({ children }: { children: string }) {
  return (
    <Text accessibilityRole="alert" className="text-sm text-red-700">
      {children}
    </Text>
  );
}
