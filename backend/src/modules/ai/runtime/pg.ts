import type { Queryable } from "../../../db/pool.js";
import type { AiGateway } from "../gateway/index.js";
import { isAiBlocked } from "../kill-switch.js";
import type { ToolExecutor } from "../tools/executor.js";
import { toolRegistry } from "../tools/registry.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { ConversationsRepo } from "../../conversations/repo.js";
import type { NotificationsRepo } from "../../notifications/repo.js";
import type { TurnReads } from "../pipeline/handler.js";
import { createCustomerFinisher } from "./customer-finish.js";
import { createCustomerPrepare } from "./customer-prepare.js";
import { createMerchantFinisher } from "./merchant-finish.js";
import { createLogisticsPrepare } from "./logistics-run.js";
import { createMerchantPrepare } from "./merchant-prepare.js";
import type { MemoryContextProvider } from "../context/memory-context.js";
import type { ShopContextProvider } from "../context/shop-context.js";
import type { AssistantStore } from "./assistant-store.js";
import { createGatewayModel, gatewayCtxFor } from "./gateway-model.js";
import { loadGrantedToolKeys } from "./grants-read.js";
import { createAgentRunHandler } from "./handler.js";
import type { AgentRunDeps } from "./handler.js";
import { pgRunStore } from "./run-store.js";
import { buildToolOffers } from "./tool-offer.js";
import { verifyFinalText } from "./verify-final.js";

/**
 * The `agent.run` handler wired to the database (phase 33A-3b-1) and, since 33A-3b-2, to the model port of the AI gateway: with a `gateway`
 * every step is one `callPrompt` of the task `agent_step`, and the model is told only about the tools the agent has an enabled grant for that
 * are registered, have a description and an `execute` function and are not sensitive. Without a `gateway` (and without a `model`) every run is
 * closed as stopped (`model_stopped`) at no cost. The message building is STILL not wired: `prepare` returns null by default, so a run closes as
 * `blocked` before any model call. 33A-3c gives it the messages. Nothing creates an `agent.run` event yet.
 */
export function pgAgentRunHandler(deps: {
  executor: ToolExecutor;
  disabledScopes: readonly string[];
  clock?: AgentRunDeps["clock"];
  model?: AgentRunDeps["model"];
  gateway?: Pick<AiGateway, "callPrompt">;
  registry?: Pick<ToolRegistry, "get">;
  prepare?: AgentRunDeps["prepare"];
  /** Phase 33A-3c-1: what a customer chat run needs to start (the message) and to end (the stored reply, the hand-over). Without it `prepare` is null and a run closes as `blocked`. */
  customerChat?: {
    reads: TurnReads;
    conversations: Pick<ConversationsRepo, "get" | "listMessages" | "lock" | "update" | "findMessageByClientKey" | "insertMessage">;
    notifications: Pick<NotificationsRepo, "insert">;
  };
  /** Phase 33B-1: what a merchant assistant run needs to start (the thread, the message, the permissions of the person) and to end (the stored answer). Without it a merchant run closes as `blocked`. */
  merchantAssistant?: { store: Pick<AssistantStore, "thread" | "message" | "earlier" | "permissions" | "answered" | "append">; /** Phase 33B-2: the shop context line of the history. Without it the history has no context line. */ context?: Pick<ShopContextProvider, "build">; /** Phase 33B-3d: the memory line of the history. Without it the history has none. */ memory?: Pick<MemoryContextProvider, "build"> };
}) {
  const customerPrepare = deps.customerChat ? createCustomerPrepare(deps.customerChat) : null;
  const customerFinish = deps.customerChat ? createCustomerFinisher(deps.customerChat) : null;
  const merchantPrepare = deps.merchantAssistant ? createMerchantPrepare({ assistant: deps.merchantAssistant.store, ...(deps.merchantAssistant.context ? { context: deps.merchantAssistant.context } : {}), ...(deps.merchantAssistant.memory ? { memory: deps.merchantAssistant.memory } : {}) }) : null;
  const merchantFinish = deps.merchantAssistant ? createMerchantFinisher({ assistant: deps.merchantAssistant.store }) : null;
  const logisticsPrepare = deps.merchantAssistant ? createLogisticsPrepare({ permissions: (q, s, u) => deps.merchantAssistant!.store.permissions(q, s, u) }) : null;
  // One handler serves every kind of agent; the kind of the RUN decides, and a kind without its parts is closed as `blocked`.
  const prepare: AgentRunDeps["prepare"] = async (ctx, run) => (run.agentKind === "logistics_exception" ? (logisticsPrepare ? logisticsPrepare(ctx, run) : null) : run.agentKind === "merchant_assistant" ? (merchantPrepare ? merchantPrepare(ctx, run) : null) : customerPrepare ? customerPrepare(ctx, run) : null);
  const onFinished: NonNullable<AgentRunDeps["onFinished"]> = async (q, run, result, ctx) => {
    if (run.agentKind === "merchant_assistant") await merchantFinish?.(q, run, result, ctx);
    // Only a customer run replies to a customer. A logistics run stores its advice through its tool and needs no finisher.
    else if (run.agentKind === "customer_chat") await customerFinish?.(q, run, result, ctx);
  };
  const gateway = deps.gateway;
  const model: AgentRunDeps["model"] =
    deps.model ??
    (gateway
      ? async (ctx, run) => {
          const granted = await ctx.inTx((q) => loadGrantedToolKeys(q, run.agentId));
          return createGatewayModel({ gateway, ctx: gatewayCtxFor(run), offers: buildToolOffers(deps.registry ?? toolRegistry, granted, "shop") });
        }
      : () => null);
  return createAgentRunHandler({
    store: pgRunStore,
    executor: deps.executor,
    clock: deps.clock ?? { now: () => Date.now() },
    model,
    prepare: deps.prepare ?? (deps.customerChat || deps.merchantAssistant ? prepare : async () => null),
    ...(deps.customerChat || deps.merchantAssistant ? { onFinished } : {}),
    verifyFinal: verifyFinalText,
    isBlocked: (q: Queryable, t) => isAiBlocked(q, deps.disabledScopes, { scope: "shop", shopId: t.shopId, agentKind: t.agentKind }),
  });
}
