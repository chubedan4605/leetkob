import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateSubmissionBodySchema,
  SANDBOX_DEFAULTS,
  type JudgeJobPayload,
  type SubmissionResponse,
} from "@leetkob/contracts";
import { authenticateRequest } from "../../common/auth.js";
import { ProblemError } from "../../common/problem-error.js";
import type { SubmissionsRepository } from "./submissions.repository.js";

export interface JudgeQueueEnqueuer {
  enqueueSubmission(payload: JudgeJobPayload): Promise<void>;
}

const LabIdParamsSchema = z.object({
  labId: z.string().uuid("labId must be a valid UUID"),
});

const SubmissionIdParamsSchema = z.object({
  submissionId: z.string().uuid("submissionId must be a valid UUID"),
});

const IdempotencyHeaderSchema = z
  .string({ required_error: "Idempotency-Key header is required" })
  .uuid("Idempotency-Key must be a valid UUID");

export function registerSubmissionRoutes(
  app: FastifyInstance,
  deps: {
    repo: SubmissionsRepository;
    clock: () => Date;
    queue: JudgeQueueEnqueuer;
    jwtSecret?: string;
  },
): void {
  const authOpts = () => ({ jwtSecret: deps.jwtSecret, now: deps.clock() });

  /**
   * POST /api/v1/labs/:labId/submissions
   * Contract: docs/contract/post-lab-submissions.md (PA#2 Feature I3, D1, FAQ-01..05)
   */
  app.post("/api/v1/labs/:labId/submissions", async (request, reply) => {
    const receivedAt = deps.clock();
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { labId } = LabIdParamsSchema.parse(request.params);
    const idempotencyKey = IdempotencyHeaderSchema.parse(request.headers["idempotency-key"]);

    // Validate body excluding 64KB first so >64KB returns 413 per FAQ-05
    const body = CreateSubmissionBodySchema.parse(request.body);
    const codeByteLength = Buffer.byteLength(body.sourceCode, "utf8");

    // Theo FAQ-05: Kích thước code > 64 KB bị từ chối khi nộp, không tính là một lần nộp
    if (codeByteLength > SANDBOX_DEFAULTS.MAX_SOURCE_BYTES) {
      throw new ProblemError({
        status: 413,
        typeSlug: "source-code-too-large",
        title: "Source code exceeds 64 KB limit",
        detail: `Submitted code is ${codeByteLength} bytes; maximum allowed is ${SANDBOX_DEFAULTS.MAX_SOURCE_BYTES} bytes (FAQ-05).`,
        code: "SOURCE_CODE_TOO_LARGE",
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

    // Theo FAQ-01: Chỉ sinh viên thuộc lớp của lab mới được nộp bài
    if (principal.role !== "STUDENT") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only enrolled students may submit code",
        detail: "Caller role is not STUDENT for this class lab (FAQ-01).",
        code: "FORBIDDEN_ROLE",
      });
    }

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

    const codeSha256 = crypto.createHash("sha256").update(body.sourceCode, "utf8").digest("hex");

    // Idempotency check BEFORE deadline check so retries of an in-time submission succeed cleanly
    const existing = await deps.repo.findByIdempotencyKey(labId, principal.userId, idempotencyKey);
    if (existing) {
      if (existing.codeSha256 !== codeSha256) {
        throw new ProblemError({
          status: 422,
          typeSlug: "idempotency-conflict",
          title: "Idempotency-Key reused with different source code",
          detail: "The provided Idempotency-Key was already used with a different payload.",
          code: "IDEMPOTENCY_CONFLICT",
        });
      }

      const replayResponse: SubmissionResponse = {
        submissionId: existing.id,
        labId: existing.labId,
        studentId: existing.studentId,
        status: existing.verdict,
        isCounted: existing.isCounted,
        receivedAt: existing.receivedAt.toISOString(),
        codeByteLength: existing.codeByteLength,
        idempotentReplay: true,
      };
      return reply.status(200).send(replayResponse);
    }

    // Theo FAQ-03: Hạn được so với thời điểm server nhận bài
    if (receivedAt < lab.opensAt) {
      throw new ProblemError({
        status: 409,
        typeSlug: "lab-not-open",
        title: "Lab has not opened for submissions yet",
        detail: `Server received submission at ${receivedAt.toISOString()}, before opensAt ${lab.opensAt.toISOString()}.`,
        code: "LAB_NOT_OPEN",
      });
    }

    if (receivedAt > lab.dueAt) {
      throw new ProblemError({
        status: 409,
        typeSlug: "deadline-passed",
        title: "Lab submission deadline has passed",
        detail: `Server received submission at ${receivedAt.toISOString()}, after deadline ${lab.dueAt.toISOString()} (FAQ-03).`,
        code: "DEADLINE_PASSED",
      });
    }

    const created = await deps.repo.createCountedSubmission({
      labId,
      studentId: principal.userId,
      idempotencyKey,
      sourceCode: body.sourceCode,
      codeSha256,
      codeByteLength,
      receivedAt,
    });

    await deps.queue.enqueueSubmission({
      jobId: crypto.randomUUID(),
      submissionId: created.id,
      labId: created.labId,
      sourceCode: created.sourceCode,
      cpuTimeLimitSeconds: lab.cpuTimeLimitSeconds,
      memoryLimitMb: lab.memoryLimitMb,
      testCases: lab.testCases ?? [],
    });

    const responsePayload: SubmissionResponse = {
      submissionId: created.id,
      labId: created.labId,
      studentId: created.studentId,
      status: created.verdict,
      isCounted: created.isCounted,
      receivedAt: created.receivedAt.toISOString(),
      codeByteLength: created.codeByteLength,
      idempotentReplay: false,
    };

    return reply.status(201).send(responsePayload);
  });

  /**
   * GET /api/v1/labs/:labId/submissions
   * Theo FAQ-01, FAQ-02, FAQ-09, FAQ-12 & PA#3 Syllabus Rule:
   * - Student sees ONLY their own judge status (`PENDING -> RUNNING -> AC/WA/TLE/MLE/RE/CE`) and
   *   test pass counts; NEVER receives constraint verdicts, evidence, or deductions before Publish.
   * - Class TA sees submissions for their class lab; TA of another class gets 403 Forbidden.
   */
  app.get("/api/v1/labs/:labId/submissions", async (request, reply) => {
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

    let filterStudentId: string | undefined;
    if (principal.role === "STUDENT") {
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
      filterStudentId = principal.userId;
    } else if (principal.role === "TA") {
      const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
      if (!isClassTa) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: `TA ${principal.userId} cannot view submissions of class ${lab.classId} (FAQ-01).`,
          code: "NOT_CLASS_TA",
        });
      }
    }

    const submissions = await deps.repo.listSubmissionsByLab(labId, filterStudentId);
    return reply.status(200).send({
      labId,
      published: lab.publishedAt !== null,
      submissions: submissions.map((s) => ({
        submissionId: s.id,
        labId: s.labId,
        studentId: s.studentId,
        status: s.verdict,
        compileMessage: s.compileMessage ?? null,
        isCounted: s.isCounted,
        codeByteLength: s.codeByteLength,
        receivedAt: s.receivedAt.toISOString(),
        judgedAt: s.judgedAt ? s.judgedAt.toISOString() : null,
        passedTests: s.passedTests ?? 0,
        totalTests: s.totalTests ?? 0,
      })),
    });
  });

  /**
   * GET /api/v1/submissions/:submissionId
   * Theo FAQ-01 & FAQ-12: Student sees only own submission judge status; no constraint findings leaked.
   */
  app.get("/api/v1/submissions/:submissionId", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { submissionId } = SubmissionIdParamsSchema.parse(request.params);

    const sub = await deps.repo.findSubmissionById(submissionId);
    if (!sub) {
      throw new ProblemError({
        status: 404,
        typeSlug: "submission-not-found",
        title: "Submission not found",
        detail: `No submission found with id ${submissionId}.`,
        code: "SUBMISSION_NOT_FOUND",
      });
    }

    if (principal.role === "STUDENT" && sub.studentId !== principal.userId) {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-submission-access",
        title: "Students can only view their own submissions",
        detail: "Access to another student's submission is prohibited (FAQ-01).",
        code: "NOT_SUBMISSION_OWNER",
      });
    }

    if (principal.role === "TA") {
      const lab = await deps.repo.findLabById(sub.labId);
      if (lab && !(await deps.repo.isClassMember(lab.classId, principal.userId, "TA"))) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: "TA cannot view submissions from another class (FAQ-01).",
          code: "NOT_CLASS_TA",
        });
      }
    }

    return reply.status(200).send({
      submissionId: sub.id,
      labId: sub.labId,
      studentId: sub.studentId,
      status: sub.verdict,
      compileMessage: sub.compileMessage ?? null,
      isCounted: sub.isCounted,
      codeByteLength: sub.codeByteLength,
      receivedAt: sub.receivedAt.toISOString(),
      judgedAt: sub.judgedAt ? sub.judgedAt.toISOString() : null,
      passedTests: sub.passedTests ?? 0,
      totalTests: sub.totalTests ?? 0,
    });
  });

  /**
   * POST /api/v1/labs/:labId/publish
   * Theo FAQ-12: Chỉ Publish được khi đã hết hạn VÀ hàng chờ không còn mục chưa quyết; idempotent.
   */
  app.post("/api/v1/labs/:labId/publish", async (request, reply) => {
    const now = deps.clock();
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

    if (principal.role !== "TA") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only TAs of this class may publish grades",
        detail: "Caller role must be TA (FAQ-01, FAQ-12).",
        code: "FORBIDDEN_ROLE",
      });
    }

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

    if (now <= lab.dueAt) {
      throw new ProblemError({
        status: 409,
        typeSlug: "cannot-publish-before-deadline",
        title: "Cannot publish grades before lab deadline",
        detail: "Lab deadline must pass before grades can be published (FAQ-12).",
        code: "DEADLINE_NOT_PASSED",
      });
    }

    const pendingCount = await deps.repo.countPendingReviewItems(labId);
    if (pendingCount > 0) {
      throw new ProblemError({
        status: 409,
        typeSlug: "review-queue-not-empty",
        title: "Cannot publish while review queue has unresolved items",
        detail: `There are still ${pendingCount} unresolved review items in the queue (FAQ-09, FAQ-12).`,
        code: "REVIEW_QUEUE_NOT_EMPTY",
      });
    }

    const { alreadyPublished } = await deps.repo.markLabPublished(labId, now);
    return reply.status(200).send({
      labId,
      publishedAt: (lab.publishedAt ?? now).toISOString(),
      idempotentReplay: alreadyPublished,
    });
  });

  /**
   * GET /api/v1/labs/:labId/review-queue
   * Theo FAQ-01 & FAQ-08: Chỉ TA phụ trách lớp của lab mới xem được Review Queue;
   * sinh viên và TA lớp khác bị chặn với RFC 9457 403 Forbidden.
   */
  app.get("/api/v1/labs/:labId/review-queue", async (request, reply) => {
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

    if (principal.role !== "TA") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only class TAs may access the review queue",
        detail: "Students cannot view constraint findings before publication (FAQ-01, FAQ-08).",
        code: "FORBIDDEN_ROLE",
      });
    }

    const isClassTa = await deps.repo.isClassMember(lab.classId, principal.userId, "TA");
    if (!isClassTa) {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "TA is not assigned to this lab's class",
        detail: `TA ${principal.userId} cannot access review queue of class ${lab.classId} (FAQ-01).`,
        code: "NOT_CLASS_TA",
      });
    }

    const items = await deps.repo.listReviewQueueByLab(labId);
    return reply.status(200).send({
      labId,
      total: items.length,
      pendingCount: items.filter((i) => i.taDecision === "PENDING").length,
      items,
    });
  });

  /**
   * GET /api/v1/submissions/:submissionId/events
   * Realtime Judge Verdict stream via Server-Sent Events (Feature D4, FAQ-02: hides test input/output)
   */
  app.get("/api/v1/submissions/:submissionId/events", async (request, reply) => {
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { submissionId } = SubmissionIdParamsSchema.parse(request.params);

    const sub = await deps.repo.findSubmissionById(submissionId);
    if (!sub) {
      throw new ProblemError({
        status: 404,
        typeSlug: "submission-not-found",
        title: "Submission not found",
        detail: `No submission found with id ${submissionId}.`,
        code: "SUBMISSION_NOT_FOUND",
      });
    }

    if (principal.role === "STUDENT" && sub.studentId !== principal.userId) {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-submission-access",
        title: "Students can only view their own submissions",
        detail: "Access to another student's submission is prohibited (FAQ-01).",
        code: "NOT_SUBMISSION_OWNER",
      });
    }

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });

    const initialEvent = JSON.stringify({
      submissionId: sub.id,
      overallVerdict: sub.verdict,
    });
    reply.raw.write(`event: verdict\ndata: ${initialEvent}\n\n`);
    reply.raw.end();
  });
}
