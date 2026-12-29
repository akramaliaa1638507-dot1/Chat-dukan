"use client";

import { clientErrorReporting, sendClientError } from "@chatdukan/shared";
import { useApiClient, useAuth } from "@chatdukan/shared/hooks";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

/** Phase 257: sends crashes of signed-in people to our server. Shows nothing. */
export function ClientErrorReporting() {
  const client = useApiClient();
  const { status } = useAuth();
  const pathname = usePathname();

  useEffect(() => clientErrorReporting.screen(pathname ?? ""), [pathname]);
  // Not undone on unmount: the error screen replaces this component and still needs to send.
  useEffect(() => clientErrorReporting.connect(status === "signedIn" ? (report) => sendClientError(client, report) : null, "web"), [client, status]);
  useEffect(() => {
    const onError = (e: ErrorEvent) => clientErrorReporting.report(e.error);
    const onRejection = (e: PromiseRejectionEvent) => clientErrorReporting.report(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
