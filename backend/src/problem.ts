import type { Problem } from "@chatdukan/shared";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly headers: Record<string, string>;
  readonly errors: { path: string; message: string }[] | undefined;

  constructor(
    status: number,
    code: string,
    title: string,
    detail?: string,
    headers: Record<string, string> = {},
    errors?: { path: string; message: string }[],
  ) {
    super(detail ?? title);
    this.headers = headers;
    this.errors = errors;
    this.status = status;
    this.code = code;
    this.title = title;
  }
}

export function toProblem(err: HttpError, requestId: string): Problem {
  return {
    type: "about:blank",
    title: err.title,
    status: err.status,
    detail: err.message,
    code: err.code,
    request_id: requestId,
    ...(err.errors ? { errors: err.errors } : {}),
  };
}
