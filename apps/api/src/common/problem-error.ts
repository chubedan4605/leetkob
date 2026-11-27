import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import type { ProblemDetails } from "@leetkob/contracts";

/**
 * RFC 9457 Problem Details Error (`application/problem+json`) — PA#2 Feature I3
 */
export class ProblemError extends Error {
  public readonly status: number;
  public readonly typeSlug: string;
  public readonly title: string;
  public readonly code: string;
  public readonly errors?: Array<{ field: string; message: string }>;

  constructor(opts: {
    status: number;
    typeSlug: string;
    title: string;
    detail: string;
    code: string;
    errors?: Array<{ field: string; message: string }>;
  }) {
    super(opts.detail);
    this.name = "ProblemError";
    this.status = opts.status;
    this.typeSlug = opts.typeSlug;
    this.title = opts.title;
    this.code = opts.code;
    this.errors = opts.errors;
  }
}

export function problemErrorHandler(
  error: FastifyError | ProblemError | ZodError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (error instanceof ProblemError) {
    const payload: ProblemDetails = {
      type: `https://leetkob.dev/problems/${error.typeSlug}`,
      title: error.title,
      status: error.status,
      detail: error.message,
      instance: request.url,
      code: error.code,
      ...(error.errors ? { errors: error.errors } : {}),
    };
    void reply.status(error.status).type("application/problem+json").send(payload);
    return;
  }

  if (error instanceof ZodError) {
    const payload: ProblemDetails = {
      type: "https://leetkob.dev/problems/validation-error",
      title: "Request validation failed",
      status: 400,
      detail: "One or more request fields failed schema validation.",
      instance: request.url,
      code: "VALIDATION_ERROR",
      errors: error.issues.map((issue) => ({
        field: issue.path.join(".") || "root",
        message: issue.message,
      })),
    };
    void reply.status(400).type("application/problem+json").send(payload);
    return;
  }

  request.log.error(error);
  const payload: ProblemDetails = {
    type: "https://leetkob.dev/problems/internal-server-error",
    title: "Internal server error",
    status: 500,
    detail: "An unexpected server error occurred.",
    instance: request.url,
    code: "INTERNAL_ERROR",
  };
  void reply.status(500).type("application/problem+json").send(payload);
}
