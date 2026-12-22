import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  APPEAL_ERROR_CODES,
  CreateAppealBodySchema,
  ManualGradeOverrideBodySchema,
  ResolveAppealBodySchema,
} from "@leetkob/contracts";
import { authenticateRequest } from "../../common/auth.js";
import { ProblemError } from "../../common/problem-error.js";
import { assertAppealAllowed } from "../../domain/grading-rules.js";
import type {
  AppealRecord,
  GradeRecord,
  SubmissionsRepository,
} from "../submissions/submissions.repository.js";

const SubmissionIdParamsSchema = z.object({
  submissionId: z.string().uuid("submissionId must be a valid UUID"),
});

const LabIdParamsSchema = z.object({
  labId: z.string().uuid("labId must be a valid UUID"),
});

const AppealIdParamsSchema = z.object({
  appealId: z.string().uuid("appealId must be a valid UUID"),
});

const LabSubmissionParamsSchema = z.object({
  labId: z.string().uuid("labId must be a valid UUID"),
  submissionId: z.string().uuid("submissionId must be a valid UUID"),
});

function serializeAppeal(appeal: AppealRecord, currentScore?: number | null) {
  return {
    id: appeal.id,
    findingId: appeal.findingId,
    labId: appeal.labId,
    submissionId: appeal.submissionId,
    studentId: appeal.studentId,
    studentEmail: appeal.studentEmail ?? null,
    studentName: appeal.studentName ?? null,
    constraintCode: appeal.constraintCode,
    constraintText: appeal.constraintText,
    deduction: appeal.deduction,
    evidence: appeal.evidence,
    studentReason: appeal.studentReason,
    status: appeal.status,
    taResponse: appeal.taResponse,
    resolvedById: appeal.resolvedById,
    resolvedByName: appeal.resolvedByName,
    createdAt: appeal.createdAt.toISOString(),
    resolvedAt: appeal.resolvedAt ? appeal.resolvedAt.toISOString() : null,
    ...(currentScore !== undefined ? { currentFinalScore: currentScore } : {}),
  };
}

function serializeGrade(grade: GradeRecord | null) {
  if (!grade) return null;
  return {
    id: grade.id,
    labId: grade.labId,
    submissionId: grade.submissionId,
    studentId: grade.studentId,
    finalScore: grade.finalScore,
    isManualOverride: grade.isManualOverride,
    overrideReason: grade.overrideReason,
    updatedAt: grade.updatedAt.toISOString(),
  };
}

export function registerAppealRoutes(
  app: FastifyInstance,
  deps: {
    repo: SubmissionsRepository;
    clock: () => Date;
    jwtSecret?: string;
  },
): void {
  const authOpts = () => ({ jwtSecret: deps.jwtSecret, now: deps.clock() });

  /**
   * POST /api/v1/submissions/:submissionId/appeals
   * Contract: docs/contract/appeals.md (PA5-T03)
   * Theo FAQ-01, FAQ-08, FAQ-13, FAQ-14:
   * - Kiểm tra chủ sở hữu bài nộp (403 NOT_SUBMISSION_OWNER) TRƯỚC Publish (Bước 6).
   * - Kiểm tra đã Publish (409 GRADES_NOT_PUBLISHED) trước khi tìm finding (Bước 2b).
   * - Mỗi khoản trừ chỉ được khiếu nại 1 lần trong 7 ngày, không mở lại (409 APPEAL_ALREADY_EXISTS).
   */
  app.post("/api/v1/submissions/:submissionId/appeals", async (request, reply) => {
    const now = deps.clock();
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { submissionId } = SubmissionIdParamsSchema.parse(request.params);
    const body = CreateAppealBodySchema.parse(request.body);

    // (1) Role check
    if (principal.role !== "STUDENT") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only students may submit grade appeals",
        detail: "Caller role must be STUDENT to file an appeal (FAQ-01, FAQ-13).",
        code: APPEAL_ERROR_CODES.FORBIDDEN_ROLE,
      });
    }

    // (2) Ownership check BEFORE publish check so Step 6 always returns 403 NOT_SUBMISSION_OWNER
    const submission = await deps.repo.findSubmissionById(submissionId);
    if (!submission) {
      throw new ProblemError({
        status: 404,
        typeSlug: "submission-not-found",
        title: "Submission not found",
        detail: `No submission exists with id ${submissionId}.`,
        code: APPEAL_ERROR_CODES.SUBMISSION_NOT_FOUND,
      });
    }

    if (submission.studentId !== principal.userId) {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-submission-access",
        title: "Students can only appeal their own submissions",
        detail: "Cannot file an appeal on another student's submission (FAQ-01).",
        code: APPEAL_ERROR_CODES.NOT_SUBMISSION_OWNER,
      });
    }

    const lab = await deps.repo.findLabById(submission.labId);
    if (!lab) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `No lab exists with id ${submission.labId}.`,
        code: APPEAL_ERROR_CODES.LAB_NOT_FOUND,
      });
    }

    // (3) & (4) & (6) Publish check (Bước 2b), 7-day window, and reason length (FAQ-13)
    assertAppealAllowed({
      now,
      labPublishedAt: lab.publishedAt,
      existingAppealExists: false,
      studentReason: body.reason,
    });

    // Find the finding for (submissionId, constraintCode)
    const labFindings = await deps.repo.listReviewQueueByLab(lab.id);
    const matchingFinding = labFindings.find(
      (f) =>
        f.submissionId === submission.id &&
        (f.constraintCode === body.constraintCode || f.constraintId === body.constraintCode),
    );

    if (!matchingFinding) {
      throw new ProblemError({
        status: 404,
        typeSlug: "deduction-not-found",
        title: "Confirmed deduction not found",
        detail: `No confirmed deduction exists for constraint '${body.constraintCode}' on submission ${submissionId}.`,
        code: APPEAL_ERROR_CODES.DEDUCTION_NOT_FOUND,
      });
    }

    // (5) One appeal per deduction — student cannot reopen (FAQ-14)
    const existingAppeal = await deps.repo.findAppealByFindingId(matchingFinding.id);
    if (existingAppeal) {
      assertAppealAllowed({
        now,
        labPublishedAt: lab.publishedAt,
        existingAppealExists: true,
        studentReason: body.reason,
      });
    }

    if (matchingFinding.taDecision !== "APPROVED_VIOLATION") {
      throw new ProblemError({
        status: 404,
        typeSlug: "deduction-not-found",
        title: "Confirmed deduction not found",
        detail: `Constraint '${body.constraintCode}' has no active deduction on submission ${submissionId}.`,
        code: APPEAL_ERROR_CODES.DEDUCTION_NOT_FOUND,
      });
    }

    const created = await deps.repo.createAppeal({
      findingId: matchingFinding.id,
      studentId: principal.userId,
      studentReason: body.reason,
      createdAt: now,
    });

    return reply.status(201).send({ appeal: serializeAppeal(created) });
  });

  /**
   * GET /api/v1/labs/:labId/appeals
   * Theo FAQ-01 & FAQ-13: Chỉ TA phụ trách lớp của lab (hoặc Admin) được xem danh sách khiếu nại.
   */
  app.get("/api/v1/labs/:labId/appeals", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { labId } = LabIdParamsSchema.parse(request.params);

    if (principal.role !== "TA" && principal.role !== "ADMIN") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only class TAs may view lab appeals",
        detail: "Students cannot view the class appeals queue (FAQ-01).",
        code: APPEAL_ERROR_CODES.FORBIDDEN_ROLE,
      });
    }

    const lab = await deps.repo.findLabById(labId);
    if (!lab) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `No lab exists with id ${labId}.`,
        code: APPEAL_ERROR_CODES.LAB_NOT_FOUND,
      });
    }

    if (principal.role === "TA") {
      const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
      if (!isClassTa) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: `TA ${principal.userId} cannot view appeals of class ${lab.classId} (FAQ-01).`,
          code: APPEAL_ERROR_CODES.NOT_CLASS_TA,
        });
      }
    }

    const [appeals, grades] = await Promise.all([
      deps.repo.listAppealsByLab(labId),
      deps.repo.listGradesByLab(labId),
    ]);
    const scoreBySub = new Map(grades.map((g) => [g.submissionId, g.finalScore]));

    return reply.status(200).send({
      labId,
      total: appeals.length,
      pendingCount: appeals.filter((a) => a.status === "PENDING").length,
      appeals: appeals.map((a) => serializeAppeal(a, scoreBySub.get(a.submissionId) ?? null)),
    });
  });

  /**
   * POST /api/v1/appeals/:appealId/resolve
   * Contract: docs/contract/appeals.md (PA5-T04)
   * Theo FAQ-12, FAQ-13 & FAQ-14:
   * - TA Accept hoặc Reject đều bắt buộc ghi lý do (>= 5 ký tự).
   * - Accept tự động gỡ khoản trừ, tính lại & lưu Grade.finalScore + ghi AuditLog (who/when/why).
   */
  app.post("/api/v1/appeals/:appealId/resolve", async (request, reply) => {
    const now = deps.clock();
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { appealId } = AppealIdParamsSchema.parse(request.params);
    const body = ResolveAppealBodySchema.parse(request.body);

    if (principal.role !== "TA" && principal.role !== "ADMIN") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only class TAs may resolve appeals",
        detail: "Students cannot resolve appeals (FAQ-01, FAQ-13).",
        code: APPEAL_ERROR_CODES.FORBIDDEN_ROLE,
      });
    }

    const existing = await deps.repo.findAppealById(appealId);
    if (!existing) {
      throw new ProblemError({
        status: 404,
        typeSlug: "appeal-not-found",
        title: "Appeal not found",
        detail: `No appeal exists with id ${appealId}.`,
        code: APPEAL_ERROR_CODES.APPEAL_NOT_FOUND,
      });
    }

    const lab = await deps.repo.findLabById(existing.labId);
    if (!lab) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `No lab exists with id ${existing.labId}.`,
        code: APPEAL_ERROR_CODES.LAB_NOT_FOUND,
      });
    }

    if (principal.role === "TA") {
      const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
      if (!isClassTa) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: `TA ${principal.userId} cannot resolve appeals of class ${lab.classId} (FAQ-01).`,
          code: APPEAL_ERROR_CODES.NOT_CLASS_TA,
        });
      }
    }

    if (body.reason.trim().length < 5) {
      throw new ProblemError({
        status: 400,
        typeSlug: "resolve-reason-required",
        title: "TA resolution reason is required",
        detail: "Resolving an appeal requires an explanation of at least 5 characters (FAQ-13).",
        code: APPEAL_ERROR_CODES.RESOLVE_REASON_REQUIRED,
      });
    }

    if (existing.status !== "PENDING") {
      throw new ProblemError({
        status: 409,
        typeSlug: "appeal-already-resolved",
        title: "Appeal has already been resolved",
        detail: `Appeal ${appealId} is already ${existing.status}. Use manual grade override if adjustment is needed (FAQ-12, FAQ-14).`,
        code: APPEAL_ERROR_CODES.APPEAL_ALREADY_RESOLVED,
      });
    }

    const resolved = await deps.repo.resolveAppeal({
      appealId,
      taUserId: principal.userId,
      decision: body.decision,
      reason: body.reason,
      resolvedAt: now,
    });
    if (!resolved) {
      throw new ProblemError({
        status: 404,
        typeSlug: "appeal-not-found",
        title: "Appeal not found",
        detail: `No appeal exists with id ${appealId}.`,
        code: APPEAL_ERROR_CODES.APPEAL_NOT_FOUND,
      });
    }

    return reply.status(200).send({
      appeal: serializeAppeal(resolved.appeal, resolved.newScore),
      grade: serializeGrade(resolved.grade),
      oldScore: resolved.oldScore,
      newScore: resolved.newScore,
    });
  });

  /**
   * POST /api/v1/labs/:labId/submissions/:submissionId/grade-override
   * Contract: docs/contract/appeals.md (PA5-T04)
   * Theo FAQ-04, FAQ-12 & FAQ-14 ý 2:
   * Sau khi Publish, TA vẫn có thể tự chỉnh điểm từng bài kèm lý do & giữ điểm cũ trong AuditLog.
   */
  app.post(
    "/api/v1/labs/:labId/submissions/:submissionId/grade-override",
    async (request, reply) => {
      const now = deps.clock();
      const principal = authenticateRequest(request.headers.authorization, authOpts());
      const { labId, submissionId } = LabSubmissionParamsSchema.parse(request.params);
      const body = ManualGradeOverrideBodySchema.parse(request.body);

      if (principal.role !== "TA" && principal.role !== "ADMIN") {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "Only class TAs may override published grades",
          detail: "Students cannot override grades (FAQ-01, FAQ-12).",
          code: APPEAL_ERROR_CODES.FORBIDDEN_ROLE,
        });
      }

      const lab = await deps.repo.findLabById(labId);
      if (!lab) {
        throw new ProblemError({
          status: 404,
          typeSlug: "lab-not-found",
          title: "Lab not found",
          detail: `No lab exists with id ${labId}.`,
          code: APPEAL_ERROR_CODES.LAB_NOT_FOUND,
        });
      }

      if (principal.role === "TA") {
        const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
        if (!isClassTa) {
          throw new ProblemError({
            status: 403,
            typeSlug: "forbidden-class-access",
            title: "TA is not assigned to this lab's class",
            detail: `TA ${principal.userId} cannot override grades of class ${lab.classId} (FAQ-01).`,
            code: APPEAL_ERROR_CODES.NOT_CLASS_TA,
          });
        }
      }

      if (lab.publishedAt === null) {
        throw new ProblemError({
          status: 409,
          typeSlug: "grades-not-published",
          title: "Grades are not published yet",
          detail:
            "Post-publish manual grade override requires the lab to be published first (FAQ-12).",
          code: APPEAL_ERROR_CODES.GRADES_NOT_PUBLISHED,
        });
      }

      if (body.reason.trim().length < 5) {
        throw new ProblemError({
          status: 400,
          typeSlug: "invalid-manual-score",
          title: "Manual grade override reason is too short",
          detail: "Override reason must be at least 5 characters (FAQ-12).",
          code: APPEAL_ERROR_CODES.INVALID_MANUAL_SCORE,
        });
      }

      const outcome = await deps.repo.overrideSubmissionGrade({
        labId,
        submissionId,
        taUserId: principal.userId,
        finalScore: body.finalScore,
        reason: body.reason,
        overriddenAt: now,
      });

      if (!outcome) {
        throw new ProblemError({
          status: 404,
          typeSlug: "submission-not-found",
          title: "Submission not found in lab",
          detail: `No submission ${submissionId} found in lab ${labId}.`,
          code: APPEAL_ERROR_CODES.SUBMISSION_NOT_FOUND,
        });
      }

      return reply.status(200).send({
        grade: serializeGrade(outcome.grade),
        oldScore: outcome.oldScore,
      });
    },
  );
}
