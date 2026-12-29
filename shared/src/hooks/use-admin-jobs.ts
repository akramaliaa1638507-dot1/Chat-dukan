import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAdminDeadJobs, retryAdminDeadJob } from "../api/admin-jobs-endpoints.js";
import type { AdminRetryJobRequest } from "../admin-jobs.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

export function useAdminDeadJobs() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "dead-jobs"] as const, queryFn: () => getAdminDeadJobs(client), enabled: status === "signedIn", retry: false });
}

export function useRetryAdminDeadJob() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: AdminRetryJobRequest) => retryAdminDeadJob(client, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["me", user?.id ?? null, "admin", "dead-jobs"] }),
  });
}
