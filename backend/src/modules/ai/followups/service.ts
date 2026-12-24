import type { TxRunner } from "../../../db/pool.js";
import { writeAudit } from "../../../audit/audit-log.js";
import { HttpError } from "../../../problem.js";
import type { FollowupsRepo, TaskRow } from "./repo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Phase 143: a person reads the follow-up tasks the assistant set on one conversation and finishes an open one. Every call runs in a shop transaction of the person, so the shop wall of the database applies; a
 * conversation or task of another shop simply is not there (an empty list, or a plain 404). Finishing a task is one change, open to done, with one audit row naming the person; finishing a task that is already done
 * changes nothing and writes nothing (the answer is the task as it is). The permissions (`conversations.read` to read, `messages.send` to finish) are checked by the route.
 */
export interface FollowupsService {
  list(userId: string, shopId: string, conversationId: string, limit?: number): Promise<TaskRow[]>;
  markDone(userId: string, shopId: string, taskId: string, requestId?: string): Promise<TaskRow>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableFollowupsService: FollowupsService = unavailable<FollowupsService>();

export function createFollowupsService(deps: {
  tx: TxRunner;
  repo: FollowupsRepo;
}): FollowupsService {
  const { tx, repo } = deps;
  return {
    list: (userId, shopId, conversationId, limit) => {
      if (!UUID.test(conversationId))
        return Promise.reject(
          new HttpError(404, "conversation_not_found", "Conversation not found"),
        );
      const n = Math.min(Math.max(limit ?? 50, 1), 100);
      return tx.inShopTx(userId, shopId, (q) => repo.list(q, shopId, conversationId, n));
    },
    markDone: (userId, shopId, taskId, requestId) => {
      if (!UUID.test(taskId))
        return Promise.reject(new HttpError(404, "task_not_found", "Task not found"));
      return tx.inShopTx(userId, shopId, async (q) => {
        const r = await repo.markDone(q, shopId, taskId, userId);
        if (!r) throw new HttpError(404, "task_not_found", "Task not found");
        if (r.changed) {
          await writeAudit(q, {
            shopId,
            actor: { type: "user", id: userId },
            action: "followup_task.done",
            entityType: "followup_task",
            entityId: r.task.id,
            before: { status: "open" },
            after: { status: "done" },
            ...(requestId ? { requestId } : {}),
          });
        }
        return r.task;
      });
    },
  };
}
