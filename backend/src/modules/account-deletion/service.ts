import { HttpError } from "../../problem.js";
import { accountDeletionRequestSchema } from "@chatdukan/shared";
import type { AccountDeletionRepo, PendingRequest, SoleOwnerShop } from "./repo.js";

/**
 * Phase 160: account deletion for the signed-in person (docs/13). The route checks the second factor (aal2) before `request`; the service checks the
 * request shape (the word DELETE and the choices) and turns the database refusals of migration 61 into clear answers. It never erases anything:
 * the erase after the 14 days is phase 161, deleting the sign-in at Supabase is phase 162.
 */
export interface AccountDeletionService {
  current(userId: string): Promise<PendingRequest | null>;
  soleOwnerShops(userId: string): Promise<SoleOwnerShop[]>;
  request(userId: string, body: unknown): Promise<{ id: string; dueAt: string }>;
  cancel(userId: string): Promise<void>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableAccountDeletionService: AccountDeletionService =
  unavailable<AccountDeletionService>();

/** Refusals of migration 61 (CD151 to CD156) become clear answers. Anything else goes to the error handler. */
export function mapAccountDeletionDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "CD151") return new HttpError(401, "unauthorized", "Sign-in required");
  if (code === "CD152")
    return new HttpError(403, "account_not_deletable", "This account cannot be deleted here");
  if (code === "CD153")
    return new HttpError(409, "deletion_already_pending", "A deletion request is already waiting");
  if (code === "CD154" || code === "22P02")
    return new HttpError(
      422,
      "choices_invalid",
      "Give exactly one choice for each shop you solely own",
    );
  if (code === "CD155")
    return new HttpError(
      422,
      "new_owner_invalid",
      "The new owner must be another active member of the shop",
    );
  if (code === "CD156")
    return new HttpError(404, "no_pending_deletion", "There is no waiting deletion request");
  return err;
}

async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw mapAccountDeletionDbError(err);
  }
}

export function createAccountDeletionService(deps: {
  repo: AccountDeletionRepo;
}): AccountDeletionService {
  const { repo } = deps;
  return {
    current: (userId) => guarded(() => repo.current(userId)),
    soleOwnerShops: (userId) => guarded(() => repo.soleOwnerShops(userId)),
    async request(userId, body) {
      const p = accountDeletionRequestSchema.safeParse(body);
      if (!p.success) {
        throw new HttpError(
          422,
          "validation_error",
          "Validation failed",
          undefined,
          {},
          p.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
        );
      }
      return guarded(() => repo.request(userId, p.data.choices));
    },
    cancel: (userId) => guarded(() => repo.cancel(userId)),
  };
}
