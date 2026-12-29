import { clientErrorReporting, sendClientError } from "@chatdukan/shared";
import { useApiClient, useAuth } from "@chatdukan/shared/hooks";
import { usePathname } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";

type Handler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler(): Handler;
  setGlobalHandler(handler: Handler): void;
}

/** Phase 257: sends crashes of signed-in people to our server. Shows nothing. The app's own crash handling runs as before. */
export function ClientErrorReporting() {
  const client = useApiClient();
  const { status } = useAuth();
  const pathname = usePathname();

  useEffect(() => clientErrorReporting.screen(pathname), [pathname]);
  useEffect(() => clientErrorReporting.connect(status === "signedIn" ? (report) => sendClientError(client, report) : null, Platform.OS === "ios" ? "ios" : "android"), [client, status]);
  useEffect(() => {
    const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
    if (!utils) return;
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error, isFatal) => {
      clientErrorReporting.report(error);
      previous(error, isFatal);
    });
    return () => utils.setGlobalHandler(previous);
  }, []);
  return null;
}
