import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelCashflowExpense, createCashflowAccount, createCashflowExpense, getCashflowSummary, listCashflowAccounts, listCashflowExpenses, payCashflowExpense, cancelCashflowInvoice, createCashflowInvoice, listCashflowInvoices, payCashflowInvoice, getCashflowStatement, importCashflowStatement, matchCashflowLine, listCashflowApiKeys, createCashflowApiKey, revokeCashflowApiKey, startCashflowOnly } from "../api/cashflow-endpoints.js";
import type { ApiClient } from "../api/client.js";
import type { CreateAccountRequest, CreateExpenseRequest, CreateInvoiceRequest, ImportStatementRequest, CreateApiKeyRequest } from "../cashflow/api.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

function useCashflowQuery<T>(shopId: string | null, name: string, run: (c: ApiClient, shopId: string) => Promise<T>) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["cashflow", user?.id ?? null, shopId, name],
    queryFn: () => run(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

function useCashflowMove<V>(shopId: string | null, run: (c: ApiClient, shopId: string, v: V) => Promise<unknown>) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(client, shopId as string, v),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["cashflow"] }),
  });
}

export const useCashflowSummary = (shopId: string | null) => useCashflowQuery(shopId, "summary", getCashflowSummary);
export const useCashflowAccounts = (shopId: string | null) => useCashflowQuery(shopId, "accounts", listCashflowAccounts);
export const useCashflowExpenses = (shopId: string | null) => useCashflowQuery(shopId, "expenses", listCashflowExpenses);
export const useCreateCashflowAccount = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: CreateAccountRequest) => createCashflowAccount(c, s, v));
export const useCreateCashflowExpense = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: CreateExpenseRequest) => createCashflowExpense(c, s, v));
export const usePayCashflowExpense = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { id: string; accountId: string }) => payCashflowExpense(c, s, v.id, { account_id: v.accountId }));
export const useCancelCashflowExpense = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { id: string }) => cancelCashflowExpense(c, s, v.id));
export const useCashflowInvoices = (shopId: string | null) => useCashflowQuery(shopId, "invoices", listCashflowInvoices);
export const useCreateCashflowInvoice = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: CreateInvoiceRequest) => createCashflowInvoice(c, s, v));
export const usePayCashflowInvoice = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { id: string; accountId: string }) => payCashflowInvoice(c, s, v.id, { account_id: v.accountId }));
export const useCancelCashflowInvoice = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { id: string }) => cancelCashflowInvoice(c, s, v.id));
export function useCashflowStatement(shopId: string | null, accountId: string) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["cashflow", user?.id ?? null, shopId, "statement", accountId],
    queryFn: () => getCashflowStatement(client, shopId as string, accountId),
    enabled: status === "signedIn" && shopId !== null && accountId !== "",
  });
}
export const useImportCashflowStatement = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { accountId: string; body: ImportStatementRequest }) => importCashflowStatement(c, s, v.accountId, v.body));
export const useMatchCashflowLine = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { lineId: string; journalId: string }) => matchCashflowLine(c, s, v.lineId, { journal_id: v.journalId }));
export const useCashflowApiKeys = (shopId: string | null) => useCashflowQuery(shopId, "api-keys", listCashflowApiKeys);
export const useRevokeCashflowApiKey = (shopId: string | null) => useCashflowMove(shopId, (c, s, v: { id: string }) => revokeCashflowApiKey(c, s, v.id));
export function useCreateCashflowApiKey(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: CreateApiKeyRequest) => createCashflowApiKey(client, shopId as string, v),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["cashflow"] }),
  });
}
export function useStartCashflowOnly() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (shopId: string) => startCashflowOnly(client, shopId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
}
