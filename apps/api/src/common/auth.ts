import { z } from "zod";
import type { UserRole } from "@leetkob/contracts";
import { ProblemError } from "./problem-error.js";
import { resolveJwtSecret, verifyAccessToken } from "../modules/auth/auth.crypto.js";

export interface AuthenticatedPrincipal {
  userId: string;
  role: UserRole;
  globalRole?: "ADMIN" | "USER";
  email?: string;
  fullName?: string;
}

export interface AuthenticateOptions {
  jwtSecret?: string;
  now?: Date;
  allowDevToken?: boolean;
}

/**
 * Authenticates `Authorization: Bearer <token>`.
 * - Production: verifies HMAC-SHA256 JWT issued by `POST /api/v1/auth/login`.
 * - Non-production / contract test harness: also accepts `Bearer <ROLE>:<USER_UUID>`.
 */
export function authenticateRequest(
  authHeader: string | undefined,
  opts: AuthenticateOptions = {},
): AuthenticatedPrincipal {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new ProblemError({
      status: 401,
      typeSlug: "unauthorized",
      title: "Authentication required",
      detail: "Missing or malformed Authorization Bearer header.",
      code: "UNAUTHORIZED",
    });
  }

  const token = authHeader.slice("Bearer ".length).trim();

  // 1. Standard JWT (3 dot-separated segments)
  if (token.includes(".")) {
    const verified = verifyAccessToken(token, resolveJwtSecret(opts.jwtSecret), opts.now);
    if (!verified) {
      throw new ProblemError({
        status: 401,
        typeSlug: "unauthorized",
        title: "Invalid or expired access token",
        detail: "Bearer JWT could not be verified or has expired.",
        code: "INVALID_TOKEN",
      });
    }
    return {
      userId: verified.sub,
      role: verified.role,
      globalRole: verified.globalRole,
      email: verified.email,
      fullName: verified.fullName,
    };
  }

  // 2. Contract/test harness token (`ROLE:UUID`) — disabled in production
  const allowDevToken = opts.allowDevToken ?? process.env.NODE_ENV !== "production";
  if (allowDevToken) {
    const [rolePart, userIdPart] = token.split(":");
    const parsedRole = z.enum(["ADMIN", "TA", "STUDENT"]).safeParse(rolePart);
    const parsedUuid = z.string().uuid().safeParse(userIdPart);

    if (parsedRole.success && parsedUuid.success) {
      return {
        role: parsedRole.data,
        userId: parsedUuid.data,
        globalRole: parsedRole.data === "ADMIN" ? "ADMIN" : "USER",
      };
    }
  }

  throw new ProblemError({
    status: 401,
    typeSlug: "unauthorized",
    title: "Invalid access token",
    detail: "Bearer token could not be verified.",
    code: "INVALID_TOKEN",
  });
}
