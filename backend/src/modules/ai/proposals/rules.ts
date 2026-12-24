import { NOT_PROPOSABLE_KEY_PREFIXES, NOT_PROPOSABLE_PERMISSIONS } from "@chatdukan/shared";
import { z } from "zod";
import type { ToolDefinition } from "../tools/registry.js";

/**
 * Phase 33C-2: the pure rules of an action proposal (docs/05 section 7.2). No database, no model. Three questions:
 *   1. May this tool EVER become a proposal? (`proposableToolProblem`, asked at registration)
 *   2. May its input be stored in a proposal? Ids, enum values, numbers and booleans only: never free text, so a proposal can never hold a
 *      customer's name, a message or a note. This is what settles the erase question of brief item 397 (h): the data map entry stays subject
 *      `shop`. (`proposalInputShapeProblem` for the schema at registration, `proposalInputValueProblem` for the value at creation.)
 *   3. What does the person read? A summary written by the BACKEND from the validated input by the tool's own `summarize` (`buildProposalSummary`).
 */

export const PROPOSAL_TTL_HOURS = 24;
export const MAX_OPEN_PROPOSALS_PER_SHOP = 50;
export const MAX_PROPOSAL_EVIDENCE = 20;
export const MAX_PROPOSAL_INPUT_BYTES = 4096;
export const MAX_PROPOSAL_SUMMARY_CHARS = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENUM_TOKEN = /^[a-z][a-z0-9_.-]{0,39}$/;
const MAX_DEPTH = 4;

/** Why a tool can never be a proposal, or null. Only `sensitive` tools are asked. */
export function proposableToolProblem(
  tool: Pick<ToolDefinition, "key" | "scope" | "requiredPermission">,
): string | null {
  if (tool.scope !== "shop") return "platform proposals do not exist yet (phase 53C)";
  const prefix = NOT_PROPOSABLE_KEY_PREFIXES.find((p) => tool.key.startsWith(p));
  if (prefix)
    return `a tool whose key starts with "${prefix}" is money, refund or security work and is never proposable`;
  if ((NOT_PROPOSABLE_PERMISSIONS as readonly string[]).includes(tool.requiredPermission))
    return `the permission ${tool.requiredPermission} is never proposable`;
  return null;
}

type JsonNode = Record<string, unknown>;

function walkSchema(node: unknown, path: string, depth: number): string | null {
  if (typeof node !== "object" || node === null || Array.isArray(node))
    return `${path}: unreadable schema`;
  const n = node as JsonNode;
  if (depth > MAX_DEPTH) return `${path}: nested too deep`;
  if (Array.isArray(n["anyOf"]) || Array.isArray(n["oneOf"])) {
    for (const branch of (n["anyOf"] ?? n["oneOf"]) as unknown[]) {
      const p = walkSchema(branch, path, depth + 1);
      if (p) return p;
    }
    return null;
  }
  // zod can write a nullable as `type: ["string", "null"]`: check each type on its own.
  if (Array.isArray(n["type"])) {
    for (const type of n["type"] as unknown[]) {
      const p = walkSchema({ ...n, type }, path, depth);
      if (p) return p;
    }
    return null;
  }
  if (Array.isArray(n["enum"]))
    return n["enum"].every(
      (v) =>
        (typeof v === "string" && ENUM_TOKEN.test(v)) ||
        typeof v === "number" ||
        typeof v === "boolean" ||
        v === null,
    )
      ? null
      : `${path}: enum values must be short lower case tokens`;
  if ("const" in n)
    return typeof n["const"] === "string" && !ENUM_TOKEN.test(n["const"])
      ? `${path}: const must be a short lower case token`
      : null;
  switch (n["type"]) {
    case "string":
      return n["format"] === "uuid"
        ? null
        : `${path}: free text is not allowed (use a uuid or an enum)`;
    case "number":
    case "integer":
    case "boolean":
    case "null":
      return null;
    case "array": {
      if (typeof n["maxItems"] !== "number" || n["maxItems"] > MAX_PROPOSAL_EVIDENCE)
        return `${path}: an array needs maxItems of at most ${MAX_PROPOSAL_EVIDENCE}`;
      return walkSchema(n["items"], `${path}[]`, depth + 1);
    }
    case "object": {
      // zod writes `false` for a strict object, `{}` for a loose one and nothing for a plain one (input view): only `false` rejects unknown fields.
      if (n["additionalProperties"] !== false)
        return `${path || "input"}: an object must reject unknown fields (use .strict())`;
      const props = n["properties"];
      if (typeof props !== "object" || props === null)
        return `${path}: an object needs named fields`;
      for (const [k, v] of Object.entries(props)) {
        const p = walkSchema(v, path === "" ? k : `${path}.${k}`, depth + 1);
        if (p) return p;
      }
      return null;
    }
    default:
      return `${path || "input"}: unknown type`;
  }
}

/** Registration check for a sensitive tool's input schema. Fails closed: anything it cannot read is a problem. */
export function proposalInputShapeProblem(schema: z.ZodType): string | null {
  let json: unknown;
  try {
    json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  } catch {
    return "the input schema cannot be written as a JSON schema";
  }
  return walkSchema(json, "", 0);
}

function walkValue(v: unknown, path: string, depth: number): string | null {
  if (depth > MAX_DEPTH) return `${path}: nested too deep`;
  if (v === null || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? null : `${path}: not a finite number`;
  if (typeof v === "string")
    return UUID.test(v) || ENUM_TOKEN.test(v) ? null : `${path}: free text is not allowed`;
  if (Array.isArray(v)) {
    if (v.length > MAX_PROPOSAL_EVIDENCE) return `${path}: too many items`;
    for (const [i, item] of v.entries()) {
      const p = walkValue(item, `${path}[${i}]`, depth + 1);
      if (p) return p;
    }
    return null;
  }
  if (typeof v === "object") {
    for (const [k, item] of Object.entries(v as Record<string, unknown>)) {
      const p = walkValue(item, path === "" ? k : `${path}.${k}`, depth + 1);
      if (p) return p;
    }
    return null;
  }
  return `${path}: unsupported value`;
}

/** Creation check on the VALIDATED input: the second net behind the schema check. The input must be a plain object of at most 4096 bytes. */
export function proposalInputValueProblem(input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return "the input must be an object";
  const p = walkValue(input, "", 0);
  if (p) return p;
  return Buffer.byteLength(JSON.stringify(input), "utf8") > MAX_PROPOSAL_INPUT_BYTES
    ? "the input is over 4096 bytes"
    : null;
}

/** One line of 1 to 500 characters, or null when the tool's `summarize` threw, returned no text or returned nothing usable. */
export function buildProposalSummary(
  tool: Pick<ToolDefinition, "summarize">,
  input: unknown,
): string | null {
  if (!tool.summarize) return null;
  let raw: unknown;
  try {
    raw = tool.summarize(input);
  } catch {
    return null;
  }
  if (typeof raw !== "string") return null;
  const line = raw.replace(/\s+/g, " ").trim();
  return line.length >= 1 && line.length <= MAX_PROPOSAL_SUMMARY_CHARS ? line : null;
}
