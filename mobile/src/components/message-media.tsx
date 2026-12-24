import type { Message } from "@chatdukan/shared";
import { useMessageMediaLink } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Image, Linking, View } from "react-native";
import { Btn, ErrorText } from "./ui";

/**
 * The file of one customer message (phase 22F-3). Nothing is loaded until the member taps: a short-lived link is asked from the server
 * (conversations.read, the server decides). A photo is shown here; audio, video and documents open in the phone's own viewer through
 * that link, and only a link that starts with https:// and was just made by OUR server is ever opened (never an address from the
 * customer's message). The link lives 5 minutes: Hide, or tapping again, makes a new one.
 */
export function MessageMedia({
  shopId,
  conversationId,
  message,
}: {
  shopId: string;
  conversationId: string;
  message: Message;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const link = useMessageMediaLink(shopId, conversationId);
  const media = message.media;
  if (!media) return null;
  const isPhoto = media.kind === "image" || media.kind === "sticker";
  const file = link.data;
  const shown = isPhoto && file !== undefined && file.url.startsWith("https://");
  const press = () =>
    link.mutate(message.id, {
      onSuccess: (made) => {
        if (!isPhoto && made.url.startsWith("https://")) void Linking.openURL(made.url);
      },
    });
  return (
    <View className="gap-1">
      {shown && file && (
        <Image
          source={{ uri: file.url }}
          accessibilityLabel={t(`conversations.media.${media.kind}`)}
          resizeMode="contain"
          style={{ width: 240, height: 240 }}
        />
      )}
      {shown ? (
        <Btn label={t("conversations.mediaView.hide")} onPress={() => link.reset()} />
      ) : (
        <Btn
          label={
            link.isPending
              ? t("conversations.mediaView.loading")
              : isPhoto
                ? t("conversations.mediaView.show")
                : t("conversations.mediaView.open")
          }
          onPress={press}
          busy={link.isPending}
        />
      )}
      {link.isError && <ErrorText>{errorMessage(link.error)}</ErrorText>}
    </View>
  );
}
