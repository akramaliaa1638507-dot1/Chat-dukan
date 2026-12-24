import type { ZodType } from "zod";

/** The JSON schema a provider is asked to follow (a plain object; the provider layer sends it as is). */
export type OutputJsonSchema = Record<string, unknown>;

/**
 * One answer format (phase 25B). The CODE owns it: the JSON schema for the provider and the Zod validator that checks the provider's answer.
 * A prompt version only stores the KEY (`prompt_versions.output_schema_key`), so a text edit can never change what the code accepts.
 * The gateway refuses a call whose active prompt names another key than the one the caller expects.
 */
export interface OutputSchemaDef<T> {
  /** Stored in `prompt_versions.output_schema_key`. Lower case words and underscores, versioned by name (for example `reply_v1`). */
  key: string;
  /** The name sent to the provider with the schema. */
  schemaName: string;
  jsonSchema: OutputJsonSchema;
  validator: ZodType<T>;
}

const KEY = /^[a-z][a-z0-9_]{0,63}$/;
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** Checks the shape of a definition once, at start-up, so a bad one fails loudly and early instead of at the first customer message. */
export function defineOutputSchema<T>(def: OutputSchemaDef<T>): OutputSchemaDef<T> {
  if (!KEY.test(def.key)) throw new Error(`bad output schema key: ${def.key}`);
  if (!NAME.test(def.schemaName)) throw new Error(`bad output schema name: ${def.schemaName}`);
  if (def.jsonSchema["type"] !== "object")
    throw new Error(`the schema of ${def.key} must describe an object`);
  return Object.freeze({ ...def });
}
