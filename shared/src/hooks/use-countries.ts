import { useQuery } from "@tanstack/react-query";
import { getCountries } from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";

export function useCountries() {
  const client = useApiClient();
  return useQuery({ queryKey: ["config", "countries"], queryFn: () => getCountries(client) });
}
