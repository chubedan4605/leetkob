import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SANDBOX_DEFAULTS } from "@leetkob/contracts";
import { authenticateRequest } from "../../common/auth.js";
import { ProblemError } from "../../common/problem-error.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { LabRecord, SubmissionsRepository } from "../submissions/submissions.repository.js";

const LabIdParamsSchema = z.object({
  labId: z.string().uuid("labId must be a valid UUID"),
});

const CreateLabBodySchema = z
  .object({
    classId: z.string().uuid("classId must be a valid UUID"),
    title: z.string().trim().min(1, "Lab title is required").max(200),
    statementMd: z.string().trim().min(1, "Problem statement is required"),
    opensAt: z.string().datetime().optional(),
    dueAt: z.string().datetime(),
    cpuTimeLimitSeconds: z
      .number()
      .min(SANDBOX_DEFAULTS.MIN_CPU_TIME_SECONDS)
      .max(SANDBOX_DEFAULTS.MAX_CPU_TIME_SECONDS)
      .default(SANDBOX_DEFAULTS.DEFAULT_CPU_TIME_SECONDS),
    memoryLimitMb: z
      .number()
      .int()
      .min(SANDBOX_DEFAULTS.MIN_MEMORY_MB)
      .max(SANDBOX_DEFAULTS.MAX_MEMORY_MB)
      .default(SANDBOX_DEFAULTS.DEFAULT_MEMORY_MB),
    maxCostUsd: z.number().positive().max(10).default(1.0),
    testCases: z
      .array(
        z.object({
          input: z.string(),
          expectedOutput: z.string(),
          isSample: z.boolean().default(false),
        }),
      )
      .min(1, "At least one test case is required"),
    constraints: z
      .array(
        z.object({
          code: z
            .string()
            .trim()
            .min(1)
            .max(32)
            .regex(/^[A-Za-z0-9_-]+$/, "Constraint code must be alphanumeric"),
          description: z.string().trim().min(1, "Constraint description is required"),
          deduction: z.number().min(0).max(10),
          type: z.enum(["FORBIDDEN_LIST", "SEMANTIC"]).optional(),
        }),
      )
      .default([]),
  })
  .refine(
    (data) => {
      const opens = data.opensAt ? new Date(data.opensAt) : new Date(0);
      return new Date(data.dueAt).getTime() > opens.getTime();
    },
    { message: "dueAt must be after opensAt", path: ["dueAt"] },
  );

/**
 * Per PA#3 Rubric Criterion 3 & Brief Section 3:
 * A constraint whose text starts with "Do not use" or "Do not call" is a ban-list hard rule.
 */
export function inferConstraintType(description: string): "FORBIDDEN_LIST" | "SEMANTIC" {
  const trimmed = description.trim();
  if (/^do\s+not\s+(use|call)\b/i.test(trimmed)) {
    return "FORBIDDEN_LIST";
  }
  return "SEMANTIC";
}

function serializeLab(lab: LabRecord, includeHiddenTests: boolean) {
  const testCases = (lab.testCases ?? [])
    .filter((tc) => includeHiddenTests || tc.isSample)
    .map((tc) => ({
      testCaseId: tc.testCaseId,
      orderIndex: tc.orderIndex,
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      isSample: tc.isSample,
    }));

  return {
    id: lab.id,
    classId: lab.classId,
    title: lab.title,
    statementMd: lab.statementMd ?? "",
    opensAt: lab.opensAt.toISOString(),
    dueAt: lab.dueAt.toISOString(),
    publishedAt: lab.publishedAt ? lab.publishedAt.toISOString() : null,
    cpuTimeLimitSeconds: lab.cpuTimeLimitSeconds,
    memoryLimitMb: lab.memoryLimitMb,
    maxCostUsd: lab.maxCostUsd ?? 1.0,
    spentCostUsd: lab.spentCostUsd ?? 0.0,
    totalTestCases: (lab.testCases ?? []).length,
    testCases,
    constraints: (lab.constraints ?? []).map((c) => ({
      id: c.id,
      code: c.code ?? c.id,
      type: c.type ?? inferConstraintType(c.description),
      description: c.description,
      deduction: c.deduction,
    })),
  };
}

export function registerLabRoutes(
  app: FastifyInstance,
  deps: {
    authRepo: AuthRepository;
    repo: SubmissionsRepository;
    clock: () => Date;
    jwtSecret?: string;
  },
): void {
  const authOpts = () => ({ jwtSecret: deps.jwtSecret, now: deps.clock() });

  /**
   * GET /api/v1/labs
   * Theo FAQ-01: Trả về các lab thuộc những lớp người dùng tham gia (Admin thấy tất cả).
   */
  app.get("/api/v1/labs", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const globalRole = principal.role === "ADMIN" ? "ADMIN" : "USER";

    let labs: LabRecord[];
    if (globalRole === "ADMIN") {
      labs = await deps.repo.listAllLabs();
    } else {
      const classes = await deps.authRepo.listClassesForUser(principal.userId, "USER");
      labs = await deps.repo.listLabsByClassIds(classes.map((c) => c.id));
    }

    const includeHidden = principal.role === "TA" || principal.role === "ADMIN";
    return reply.status(200).send({
      labs: labs.map((lab) => serializeLab(lab, includeHidden)),
    });
  });

  /**
   * GET /api/v1/labs/:labId
   * Theo FAQ-01 & FAQ-02: TA lớp khác / SV lớp khác nhận 403; SV chỉ thấy sample tests.
   */
  app.get("/api/v1/labs/:labId", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { labId } = LabIdParamsSchema.parse(request.params);

    const lab = await deps.repo.findLabById(labId);
    if (!lab) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `No lab exists with id ${labId}.`,
        code: "LAB_NOT_FOUND",
      });
    }

    let canSeeHidden = false;
    if (principal.role === "ADMIN") {
      canSeeHidden = true;
    } else if (principal.role === "TA") {
      const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
      if (!isClassTa) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: `TA ${principal.userId} cannot access lab of class ${lab.classId} (FAQ-01).`,
          code: "NOT_CLASS_TA",
        });
      }
      canSeeHidden = true;
    } else {
      const isEnrolled = await deps.repo.isClassMember(lab.classId, principal.userId, "STUDENT");
      if (!isEnrolled) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "Student is not enrolled in this lab's class",
          detail: `User ${principal.userId} does not belong to class ${lab.classId} (FAQ-01).`,
          code: "NOT_CLASS_MEMBER",
        });
      }
    }

    return reply.status(200).send({ lab: serializeLab(lab, canSeeHidden) });
  });

  /**
   * POST /api/v1/labs
   * Theo PA#3 Criterion 1 & FAQ-06: TA tạo lab mới (đề bài, test cases, constraints + deduction).
   */
  app.post("/api/v1/labs", async (request, reply) => {
    const now = deps.clock();
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const body = CreateLabBodySchema.parse(request.body);

    if (principal.role !== "TA" && principal.role !== "ADMIN") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only class TAs may create labs",
        detail: "Students cannot create labs (FAQ-01).",
        code: "FORBIDDEN_ROLE",
      });
    }

    if (principal.role === "TA") {
      const isClassTa = await deps.repo.isClassMember(body.classId, principal.userId, "TA");
      if (!isClassTa) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this class",
          detail: `TA ${principal.userId} is not assigned to class ${body.classId} (FAQ-01).`,
          code: "NOT_CLASS_TA",
        });
      }
    }

    // Ensure constraint codes are unique within the lab
    const seenCodes = new Set<string>();
    for (const c of body.constraints) {
      if (seenCodes.has(c.code)) {
        throw new ProblemError({
          status: 400,
          typeSlug: "validation-error",
          title: "Duplicate constraint code",
          detail: `Constraint code '${c.code}' appears more than once.`,
          code: "DUPLICATE_CONSTRAINT_CODE",
        });
      }
      seenCodes.add(c.code);
    }

    const opensAt = body.opensAt ? new Date(body.opensAt) : now;
    const dueAt = new Date(body.dueAt);

    const created = await deps.repo.createLab({
      classId: body.classId,
      title: body.title,
      statementMd: body.statementMd,
      opensAt,
      dueAt,
      cpuTimeLimitSeconds: body.cpuTimeLimitSeconds,
      memoryLimitMb: body.memoryLimitMb,
      maxCostUsd: body.maxCostUsd,
      testCases: body.testCases.map((tc, idx) => ({
        orderIndex: idx,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        isSample: tc.isSample,
      })),
      constraints: body.constraints.map((c) => ({
        code: c.code,
        type: c.type ?? inferConstraintType(c.description),
        description: c.description,
        deduction: c.deduction,
      })),
    });

    return reply.status(201).send({ lab: serializeLab(created, true) });
  });

  /**
   * POST /api/v1/labs/:labId/close
   * Theo PA5-T02 & FAQ-12: Cho phép TA phụ trách lớp chốt hạn nộp sớm (`dueAt <= now`)
   * để mở khóa bước Publish điểm khi đã hoàn tất duyệt Review Queue.
   */
  app.post("/api/v1/labs/:labId/close", async (request, reply) => {
    const now = deps.clock();
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { labId } = LabIdParamsSchema.parse(request.params);

    if (principal.role !== "TA" && principal.role !== "ADMIN") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only class TAs may close lab submissions early",
        detail: "Students cannot close lab deadlines (FAQ-01, FAQ-12).",
        code: "FORBIDDEN_ROLE",
      });
    }

    const lab = await deps.repo.findLabById(labId);
    if (!lab) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `No lab exists with id ${labId}.`,
        code: "LAB_NOT_FOUND",
      });
    }

    if (principal.role === "TA") {
      const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
      if (!isClassTa) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: `TA ${principal.userId} is not assigned to class ${lab.classId} (FAQ-01).`,
          code: "NOT_CLASS_TA",
        });
      }
    }

    const updated = await deps.repo.closeLabEarly(labId, principal.userId, now);
    if (!updated) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `No lab exists with id ${labId}.`,
        code: "LAB_NOT_FOUND",
      });
    }

    return reply.status(200).send({ lab: serializeLab(updated, true) });
  });
}
