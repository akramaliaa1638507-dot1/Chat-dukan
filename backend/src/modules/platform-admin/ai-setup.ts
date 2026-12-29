import { z } from "zod";
import {
  adminAiModelRequestSchema, adminAiRouteRequestSchema, adminPromptChangeSchema, adminPromptCreateSchema, adminPlatformAgentRequestSchema, adminFxRateRequestSchema,
  type AdminAiSetup, type AdminPlatformAgent, type AdminFxRates, type AdminPromptDetail, type AdminPromptList,
} from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { evalTaskFor, evalTaskList } from "../ai/prompts/eval-sets.js";
import { mapAdminDbError } from "./service.js";

/** Phase 267. The database decides who may; the answer format of a prompt comes from the code, never from the request. */
export interface AdminAiSetupService {
  setup(userId: string): Promise<AdminAiSetup>;
  agent(userId: string): Promise<AdminPlatformAgent>;
  setAgent(userId: string, body: unknown): Promise<void>;
  rates(userId: string): Promise<AdminFxRates>;
  setRate(userId: string, body: unknown): Promise<void>;
  saveModel(userId: string, body: unknown): Promise<void>;
  saveRoute(userId: string, body: unknown): Promise<void>;
  prompts(userId: string): Promise<AdminPromptList>;
  prompt(userId: string, id: string): Promise<AdminPromptDetail>;
  createPrompt(userId: string, body: unknown): Promise<{ id: string; status: "draft" }>;
  changePrompt(userId: string, id: string, body: unknown): Promise<{ id: string; status: string }>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableAdminAiSetupService: AdminAiSetupService = { setup: down, agent: down, setAgent: down, rates: down, setRate: down, saveModel: down, saveRoute: down, prompts: down, prompt: down, createPrompt: down, changePrompt: down };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const p = schema.safeParse(body);
  if (!p.success) throw new HttpError(422, "validation_error", "Validation failed");
  return p.data;
}
function parseId(id: string): string {
  const p = z.string().uuid().safeParse(id);
  if (!p.success) throw new HttpError(404, "not_found", "Not found");
  return p.data;
}

function mapSetupError(err: unknown): unknown {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "CD035") return new HttpError(409, "needs_passed_run", "This version has no passed evaluation yet");
  if (code === "CD033" || code === "CD034" || code === "CD036") return new HttpError(409, "invalid_state", "This is not possible in the present state of the version");
  if (code === "23503") return new HttpError(422, "validation_error", "The provider or model is not set up");
  return mapAdminDbError(err);
}

export function createAdminAiSetupService(deps: { tx: Pick<TxRunner, "inUserTx"> }): AdminAiSetupService {
  const run = async <T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await deps.tx.inUserTx(userId, fn);
    } catch (err) {
      throw err instanceof HttpError ? err : mapSetupError(err);
    }
  };
  const value = async <T>(q: Queryable, sql: string, params: unknown[] = []): Promise<T> => (await q.query<{ v: T }>(sql, params)).rows[0]?.v as T;

  return {
    setup: (userId) => run(userId, (q) => value<AdminAiSetup>(q, "select private.admin_ai_setup() as v")),
    agent: (userId) => run(userId, async (q) => ({ status: await value<AdminPlatformAgent["status"]>(q, "select private.admin_ai_platform_agent() as v") })),
    async setAgent(userId, body) {
      const b = parse(adminPlatformAgentRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_set_platform_agent($1, $2)", [b.active, b.reason]));
    },
    rates: (userId) => run(userId, async (q) => ({ rates: await value<AdminFxRates["rates"]>(q, "select private.admin_ai_fx_rates() as v") })),
    async setRate(userId, body) {
      const b = parse(adminFxRateRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_set_fx_rate($1, $2, $3)", [b.currency, b.per_usd_micro, b.reason]));
    },
    async saveModel(userId, body) {
      const b = parse(adminAiModelRequestSchema, body);
      await run(userId, (q) =>
        q.query("select private.admin_ai_save_model($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)", [
          b.provider, b.model, b.input_per_million_micro, b.output_per_million_micro, b.audio_per_minute_micro, b.currency,
          b.supports_structured, b.supports_vision, b.supports_audio, b.active, b.reason,
        ]),
      );
    },
    async saveRoute(userId, body) {
      const b = parse(adminAiRouteRequestSchema, body);
      await run(userId, (q) =>
        q.query("select private.admin_ai_save_route($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
          b.name, b.primary_provider, b.primary_model, b.fallback_provider, b.fallback_model, b.allowed_kinds, b.needs_vision, b.active, b.reason,
        ]),
      );
    },
    prompts: (userId) => run(userId, async (q) => ({ tasks: evalTaskList(), prompts: await value<AdminPromptList["prompts"]>(q, "select private.admin_prompt_list() as v") })),
    async prompt(userId, id) {
      const versionId = parseId(id);
      return run(userId, (q) => value<AdminPromptDetail>(q, "select private.admin_prompt_get($1) as v", [versionId]));
    },
    async createPrompt(userId, body) {
      const b = parse(adminPromptCreateSchema, body);
      const task = evalTaskFor(b.task);
      // A task without an evaluation set could never be approved, so it is refused at the start.
      if (!task) throw new HttpError(422, "no_evaluation_set", "There is no evaluation set for this task");
      const id = await run(userId, (q) => value<string>(q, "select private.admin_prompt_create($1, $2, $3, $4, $5) as v", [b.task, b.agent_kind, b.content, task.set.output.key, b.reason]));
      return { id, status: "draft" as const };
    },
    async changePrompt(userId, id, body) {
      const versionId = parseId(id);
      const b = parse(adminPromptChangeSchema, body);
      const status = await run(userId, (q) => value<string>(q, "select private.admin_prompt_change($1, $2, $3, $4) as v", [versionId, b.action, b.content ?? null, b.reason]));
      return { id: versionId, status };
    },
  };
}
