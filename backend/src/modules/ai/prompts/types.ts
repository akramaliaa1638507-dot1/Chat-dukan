import type { AgentKind } from "@chatdukan/shared";

/** One active prompt version as the reader function returns it. */
export interface ActivePrompt {
  id: string;
  version: number;
  content: string;
  contentHash: string;
  outputSchemaKey: string;
}

/** The active prompts of a task: the shared one (written by us) and the shop's own one (if the shop has one). */
export interface ActivePrompts {
  shared: ActivePrompt | null;
  shop: ActivePrompt | null;
}

export interface ActivePromptQuery {
  /** null only for the company assistant (platform scope). */
  shopId: string | null;
  task: string;
  agentKind: AgentKind;
}
