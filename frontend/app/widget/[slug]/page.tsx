"use client";

import { useParams } from "next/navigation";
import { WidgetChat } from "../../widget-chat";

/**
 * The website chat window: /widget/<shop slug>. No sign-in. It is shown inside an iframe on the merchant's website (public/widget.js).
 * The app shell, the account machinery and the menu are not part of this route (providers.tsx skips them for /widget/).
 */
export default function WidgetRoute() {
  const params = useParams<{ slug: string }>();
  return <WidgetChat slug={params.slug} />;
}
