import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticateRequest } from "../../common/auth.js";
import { ProblemError } from "../../common/problem-error.js";
import { resolveJwtSecret, signAccessToken, verifyPassword } from "./auth.crypto.js";
import { derivePrimaryUserRole, type AuthRepository } from "./auth.repository.js";

const LoginBodySchema = z.object({
  email: z.string().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    authRepo: AuthRepository;
    clock: () => Date;
    jwtSecret?: string;
  },
): void {
  /**
   * POST /api/v1/auth/login
   * Authenticates Admin / TA / Student and issues signed HS256 access token.
   */
  app.post("/api/v1/auth/login", async (request, reply) => {
    const body = LoginBodySchema.parse(request.body);
    const user = await deps.authRepo.findUserByEmail(body.email);

    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new ProblemError({
        status: 401,
        typeSlug: "invalid-credentials",
        title: "Invalid email or password",
        detail: "The provided email or password is incorrect.",
        code: "INVALID_CREDENTIALS",
      });
    }

    const role = derivePrimaryUserRole(user);
    const accessToken = signAccessToken(
      {
        sub: user.id,
        email: user.email,
        fullName: user.fullName,
        globalRole: user.globalRole,
        role,
      },
      resolveJwtSecret(deps.jwtSecret),
      { now: deps.clock() },
    );

    const classes = await deps.authRepo.listClassesForUser(user.id, user.globalRole);

    return reply.status(200).send({
      accessToken,
      tokenType: "Bearer",
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        studentCode: user.studentCode,
        globalRole: user.globalRole,
        role,
        classes,
      },
    });
  });

  /**
   * GET /api/v1/auth/me
   */
  app.get("/api/v1/auth/me", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, {
      jwtSecret: deps.jwtSecret,
      now: deps.clock(),
    });

    const user = await deps.authRepo.findUserById(principal.userId);
    if (!user) {
      throw new ProblemError({
        status: 401,
        typeSlug: "unauthorized",
        title: "Account not found",
        detail: "The authenticated user account no longer exists.",
        code: "ACCOUNT_NOT_FOUND",
      });
    }

    const role = derivePrimaryUserRole(user);
    const classes = await deps.authRepo.listClassesForUser(user.id, user.globalRole);

    return reply.status(200).send({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        studentCode: user.studentCode,
        globalRole: user.globalRole,
        role,
        classes,
      },
    });
  });

  /**
   * GET /api/v1/classes
   * Theo FAQ-01: Trả về danh sách lớp người dùng được phép truy cập.
   */
  app.get("/api/v1/classes", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, {
      jwtSecret: deps.jwtSecret,
      now: deps.clock(),
    });

    const globalRole = principal.role === "ADMIN" ? "ADMIN" : "USER";
    const classes = await deps.authRepo.listClassesForUser(principal.userId, globalRole);
    return reply.status(200).send({ classes });
  });
}
