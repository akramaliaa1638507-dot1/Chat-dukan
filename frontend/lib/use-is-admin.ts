import { useAdminAiSetup, useSecurity } from "@chatdukan/shared/hooks";

/**
 * Whether to SHOW the admin menu entry. Platform staff always have a second factor, so others are never asked about.
 * It grants nothing: every admin page is checked by the server and the database.
 */
export function useIsAdmin(): boolean {
  const security = useSecurity();
  const admin = useAdminAiSetup(security.data?.mfa_enrolled === true && security.data.aal === "aal2");
  return admin.isSuccess;
}
