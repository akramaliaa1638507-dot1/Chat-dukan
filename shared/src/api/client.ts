import type { z } from "zod";
import { problemSchema } from "../schemas/problem.js";
import type { Problem } from "../schemas/problem.js";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the current access token, or null when signed out. Used from phase 4. */
  getAccessToken?: () => Promise<string | null> | string | null;
  fetchImpl?: typeof fetch;
}

export interface ApiClient {
  get<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>>;
  /** The body is sent as JSON. The caller validates it with a Zod schema first. */
  /** `extraHeaders` is for headers such as Idempotency-Key. */
  post<S extends z.ZodType>(
    path: string,
    body: unknown,
    schema: S,
    extraHeaders?: Record<string, string>,
  ): Promise<z.infer<S>>;
  /** Changes part of a resource. The body is sent as JSON. */
  patch<S extends z.ZodType>(path: string, body: unknown, schema: S): Promise<z.infer<S>>;
  /** Replaces a resource (settings). The body is sent as JSON. */
  put<S extends z.ZodType>(path: string, body: unknown, schema: S): Promise<z.infer<S>>;
  /** Deletes a resource. An answer with no body (204) reaches the schema as `null`, so pass `z.null()`. */
  delete<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>>;
}

/**
 * One typed client used by web and mobile. Every response is parsed with a Zod schema,
 * so a server/client mismatch fails loudly instead of silently.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const doFetch = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  async function request<S extends z.ZodType>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    schema: S,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<z.infer<S>> {
    const headers: Record<string, string> = { Accept: "application/json", ...(extraHeaders ?? {}) };
    const token = options.getAccessToken ? await options.getAccessToken() : null;
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await doFetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const responseBody: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const parsed = problemSchema.safeParse(responseBody);
      if (parsed.success) {
        const p: Problem = parsed.data;
        throw new ApiError(p.status, p.code, p.detail ?? p.title, p.request_id);
      }
      throw new ApiError(response.status, "unknown_error", `Request failed (${response.status})`);
    }

    const result = schema.safeParse(responseBody);
    if (!result.success) {
      throw new ApiError(
        response.status,
        "invalid_response",
        "Server response has an unexpected shape",
      );
    }
    return result.data;
  }

  return {
    get: (path, schema) => request("GET", path, schema),
    post: (path, body, schema, extraHeaders) => request("POST", path, schema, body, extraHeaders),
    put: (path, body, schema) => request("PUT", path, schema, body),
    patch: (path, body, schema) => request("PATCH", path, schema, body),
    delete: (path, schema) => request("DELETE", path, schema),
  };
}
