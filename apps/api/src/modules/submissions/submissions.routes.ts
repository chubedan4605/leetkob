import { traceparentOf, withSpan } from "@leetkob/telemetry";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateSubmissionBodySchema,
  SANDBOX_DEFAULTS,
  type JudgeJobPayload,
  type JudgeVerdict,
  type SubmissionResponse,
} from "@leetkob/contracts";
import { authenticateRequest } from "../../common/auth.js";
import { ProblemError } from "../../common/problem-error.js";
import { calculateFinalScore } from "../../domain/grading-rules.js";
import type {
  AppealRecord,
  AuditLogRecord,
  GradeRecord,
  ReviewQueueFindingRecord,
  SubmissionRecord,
  SubmissionsRepository,
} from "./submissions.repository.js";

function serializeAppealForStudent(appeal: AppealRecord) {
  return {
    id: appeal.id,
    findingId: appeal.findingId,
    constraintCode: appeal.constraintCode,
    studentReason: appeal.studentReason,
    status: appeal.status,
    taResponse: appeal.taResponse,
    resolvedById: appeal.resolvedById,
    resolvedByName: appeal.resolvedByName,
    createdAt: appeal.createdAt.toISOString(),
    resolvedAt: appeal.resolvedAt ? appeal.resolvedAt.toISOString() : null,
  };
}

function serializeAuditLog(log: AuditLogRecord) {
  return {
    id: log.id,
    action: log.action,
    actorId: log.actorId,
    actorName: log.actorName ?? null,
    reason: log.reason,
    before: log.beforeJson,
    after: log.afterJson,
    createdAt: log.createdAt.toISOString(),
  };
}

function buildPublishedGradeSummary(
  verdict: JudgeVerdict,
  findings: readonly ReviewQueueFindingRecord[],
  persistedGrade?: GradeRecord | null,
  appeals: readonly AppealRecord[] = [],
  auditLogs: readonly AuditLogRecord[] = [],
) {
  const appealsByFindingId = new Map(appeals.map((a) => [a.findingId, a]));
  const approvedViolations = findings.filter((f) => f.taDecision === "APPROVED_VIOLATION");
  const seenConstraints = new Set<string>();
  const publishedDeductions: Array<{
    findingId: string;
    constraintCode: string;
    constraintText: string;
    deduction: number;
    evidence: ReviewQueueFindingRecord["evidence"];
    appeal: ReturnType<typeof serializeAppealForStudent> | null;
  }> = [];

  for (const f of approvedViolations) {
    const code = f.constraintCode ?? f.constraintId;
    if (seenConstraints.has(code)) continue;
    seenConstraints.add(code);
    const linkedAppeal = appealsByFindingId.get(f.id) ?? null;
    publishedDeductions.push({
      findingId: f.id,
      constraintCode: code,
      constraintText: f.constraintText ?? "",
      deduction: f.deduction ?? 0,
      evidence: f.evidence,
      appeal: linkedAppeal ? serializeAppealForStudent(linkedAppeal) : null,
    });
  }

  const totalDeduction = Number(
    publishedDeductions.reduce((sum, item) => sum + item.deduction, 0).toFixed(2),
  );
  const computedScore = calculateFinalScore({
    verdict,
    confirmedDeductions: publishedDeductions.map((d) => ({
      constraintId: d.constraintCode,
      deduction: d.deduction,
    })),
  });

  return {
    publishedDeductions,
    totalDeduction,
    finalScore: persistedGrade ? persistedGrade.finalScore : computedScore,
    isManualOverride: persistedGrade?.isManualOverride ?? false,
    overrideReason: persistedGrade?.overrideReason ?? null,
    appeals: appeals.map(serializeAppealForStudent),
    gradeAuditHistory: auditLogs.map(serializeAuditLog),
  };
}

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
    passSampleRng?: () => number;
    ssePollIntervalMs?: number;
    sseMaxDurationMs?: number;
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
    const replayExisting = (existing: SubmissionRecord) => {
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
    };

    const existing = await deps.repo.findByIdempotencyKey(labId, principal.userId, idempotencyKey);
    if (existing) return replayExisting(existing);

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

    let created: SubmissionRecord;
    try {
      created = await deps.repo.createCountedSubmission({
        labId,
        studentId: principal.userId,
        idempotencyKey,
        sourceCode: body.sourceCode,
        codeSha256,
        codeByteLength,
        receivedAt,
      });
    } catch (err) {
      // A same-key retry raced the first request past the lookup above and hit the unique
      // (labId, studentId, idempotencyKey) index (Prisma P2002): the winner's row is the answer.
      if ((err as { code?: unknown } | null)?.code === "P2002") {
        const winner = await deps.repo.findByIdempotencyKey(
          labId,
          principal.userId,
          idempotencyKey,
        );
        if (winner) return replayExisting(winner);
      }
      throw err;
    }

    const jobId = crypto.randomUUID();
    await withSpan(
      "judge.enqueue",
      { attributes: { submissionId: created.id, labId: created.labId, jobId } },
      () =>
        deps.queue.enqueueSubmission({
          jobId,
          submissionId: created.id,
          labId: created.labId,
          sourceCode: created.sourceCode,
          cpuTimeLimitSeconds: lab.cpuTimeLimitSeconds,
          memoryLimitMb: lab.memoryLimitMb,
          testCases: lab.testCases ?? [],
          // Continues this request's trace in the judge; enqueuedAt feeds the queue-age gauge.
          traceparent: traceparentOf(),
          enqueuedAt: deps.clock().toISOString(),
        }),
    );
    request.log.info(
      { submissionId: created.id, labId: created.labId, jobId },
      "submission accepted and queued for judging",
    );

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
    const publishedFindingsBySub = new Map<string, ReviewQueueFindingRecord[]>();
    const gradesBySub = new Map<string, GradeRecord>();
    const appealsBySub = new Map<string, AppealRecord[]>();
    const auditsBySub = new Map<string, AuditLogRecord[]>();

    if (lab.publishedAt !== null) {
      const [allFindings, allGrades, allAppeals] = await Promise.all([
        deps.repo.listReviewQueueByLab(labId),
        deps.repo.listGradesByLab(labId),
        deps.repo.listAppealsByLab(labId),
      ]);
      for (const f of allFindings) {
        const list = publishedFindingsBySub.get(f.submissionId) ?? [];
        list.push(f);
        publishedFindingsBySub.set(f.submissionId, list);
      }
      for (const g of allGrades) {
        gradesBySub.set(g.submissionId, g);
      }
      for (const a of allAppeals) {
        const list = appealsBySub.get(a.submissionId) ?? [];
        list.push(a);
        appealsBySub.set(a.submissionId, list);
      }
      const countedIds = submissions.filter((s) => s.isCounted).map((s) => s.id);
      await Promise.all(
        countedIds.map(async (subId) => {
          auditsBySub.set(subId, await deps.repo.listAuditLogsForEntity("Submission", subId));
        }),
      );
    }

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
        testResults: s.testResults ?? [],
        ...(lab.publishedAt !== null
          ? buildPublishedGradeSummary(
              s.verdict,
              publishedFindingsBySub.get(s.id) ?? [],
              gradesBySub.get(s.id) ?? null,
              appealsBySub.get(s.id) ?? [],
              auditsBySub.get(s.id) ?? [],
            )
          : {}),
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

    const lab = await deps.repo.findLabById(sub.labId);
    if (principal.role === "TA") {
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

    // Theo Brief Sec. 3, FAQ-12 & PA#4 Criterion 4:
    // Publish là hành động DUY NHẤT làm khoản trừ điểm hiển thị với sinh viên.
    const isPublished = lab !== null && lab.publishedAt !== null;
    let publishedSummary = {};
    if (isPublished) {
      const [labFindings, grade, appeals, auditLogs] = await Promise.all([
        deps.repo.listReviewQueueByLab(sub.labId),
        deps.repo.findGradeBySubmissionId(sub.id),
        deps.repo.listAppealsBySubmission(sub.id),
        deps.repo.listAuditLogsForEntity("Submission", sub.id),
      ]);
      publishedSummary = buildPublishedGradeSummary(
        sub.verdict,
        labFindings.filter((f) => f.submissionId === sub.id),
        grade,
        appeals,
        auditLogs,
      );
    }

    return reply.status(200).send({
      submissionId: sub.id,
      labId: sub.labId,
      studentId: sub.studentId,
      status: sub.verdict,
      published: isPublished,
      compileMessage: sub.compileMessage ?? null,
      isCounted: sub.isCounted,
      codeByteLength: sub.codeByteLength,
      receivedAt: sub.receivedAt.toISOString(),
      judgedAt: sub.judgedAt ? sub.judgedAt.toISOString() : null,
      passedTests: sub.passedTests ?? 0,
      totalTests: sub.totalTests ?? 0,
      testResults: sub.testResults ?? [],
      ...publishedSummary,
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

    // Ensure server-side random ceil(10%) pass sample is drawn BEFORE checking pending queue
    await deps.repo.ensurePassSamplingForLab(labId, deps.passSampleRng);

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

    if (now <= lab.dueAt) {
      throw new ProblemError({
        status: 409,
        typeSlug: "cannot-publish-before-deadline",
        title: "Cannot publish grades before lab deadline",
        detail: "Lab deadline must pass before grades can be published (FAQ-12).",
        code: "DEADLINE_NOT_PASSED",
      });
    }

    // PA#6 F8: a verdict landing after Publish would skip the review queue, so wait for every
    // counted submission to be judged and, when Accepted, checked. A replay on a published lab stays 200.
    if (lab.publishedAt === null) {
      const unfinishedCount = await deps.repo.countUnfinishedCountedSubmissions(labId);
      if (unfinishedCount > 0) {
        throw new ProblemError({
          status: 409,
          typeSlug: "submissions-not-finished",
          title: "Cannot publish while submissions are still being judged or checked",
          detail: `There are still ${unfinishedCount} counted submissions queued, running, or Accepted but not yet checked (FAQ-12).`,
          code: "SUBMISSIONS_NOT_FINISHED",
        });
      }
    }

    const { alreadyPublished, publishedAt, gradedCount } = await deps.repo.markLabPublished(
      labId,
      now,
      principal.userId,
    );
    return reply.status(200).send({
      labId,
      publishedAt: publishedAt.toISOString(),
      gradedCount,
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

    await deps.repo.ensurePassSamplingForLab(labId, deps.passSampleRng);
    const items = await deps.repo.listReviewQueueByLab(labId);
    return reply.status(200).send({
      labId,
      total: items.length,
      pendingCount: items.filter((i) => i.taDecision === "PENDING").length,
      sampledPassCount: items.filter((i) => i.verdict === "pass" && i.isSampledPass).length,
      items,
    });
  });

  /**
   * GET /api/v1/submissions/:submissionId/events
   * Realtime Judge Verdict stream via Server-Sent Events (PA5-T05, Feature D4, FAQ-02).
   * - Authenticates strictly via Authorization Bearer header (NEVER query string token).
   * - Keeps stream open polling every 400ms across PENDING -> RUNNING -> terminal verdict,
   *   then closes cleanly (and cleans timers on client disconnect).
   * - Hides hidden test case input/output & pre-publish constraint findings.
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

    if (principal.role === "TA") {
      const lab = await deps.repo.findLabById(sub.labId);
      if (lab && !(await deps.repo.isClassMember(lab.classId, principal.userId, "TA"))) {
        throw new ProblemError({
          status: 403,
          typeSlug: "forbidden-class-access",
          title: "TA is not assigned to this lab's class",
          detail: "TA cannot subscribe to submissions from another class (FAQ-01).",
          code: "NOT_CLASS_TA",
        });
      }
    }

    const isTerminal = (verdict: JudgeVerdict) => verdict !== "PENDING" && verdict !== "RUNNING";
    const serializeVerdictEvent = (s: {
      id: string;
      verdict: JudgeVerdict;
      compileMessage?: string | null;
      passedTests?: number;
      totalTests?: number;
      judgedAt?: Date | null;
      testResults?: Array<{
        orderIndex: number;
        verdict: string;
        cpuTimeMs: number;
        memoryKb: number;
      }>;
    }) =>
      JSON.stringify({
        submissionId: s.id,
        overallVerdict: s.verdict,
        compileMessage: s.compileMessage ?? null,
        passedTests: s.passedTests ?? 0,
        totalTests: s.totalTests ?? 0,
        judgedAt: s.judgedAt ? s.judgedAt.toISOString() : null,
        testResults: s.testResults ?? [],
      });

    reply.hijack();
    const corsHeaders = reply.getHeaders();
    const rawHeaders: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(corsHeaders)) {
      if (typeof v === "string" || Array.isArray(v)) {
        rawHeaders[k] = v;
      } else if (typeof v === "number") {
        rawHeaders[k] = String(v);
      }
    }

    reply.raw.writeHead(200, {
      ...rawHeaders,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    let lastPayload = serializeVerdictEvent(sub);
    reply.raw.write(`event: verdict\ndata: ${lastPayload}\n\n`);

    if (isTerminal(sub.verdict)) {
      reply.raw.end();
      return;
    }

    const pollIntervalMs = deps.ssePollIntervalMs ?? 400;
    const maxDurationMs = deps.sseMaxDurationMs ?? 120_000;

    await new Promise<void>((resolve) => {
      let closed = false;
      let polling = false;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(pollTimer);
        clearInterval(keepAliveTimer);
        clearTimeout(maxTimer);
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
        resolve();
      };

      const pollTimer = setInterval(() => {
        if (closed || polling) return;
        polling = true;
        void deps.repo
          .findSubmissionById(submissionId)
          .then((latest) => {
            if (closed) return;
            if (!latest) {
              cleanup();
              return;
            }
            const nextPayload = serializeVerdictEvent(latest);
            if (nextPayload !== lastPayload) {
              lastPayload = nextPayload;
              reply.raw.write(`event: verdict\ndata: ${nextPayload}\n\n`);
            }
            if (isTerminal(latest.verdict)) {
              cleanup();
            }
          })
          .catch(() => {
            // Transient poll failure; keep stream alive until next tick or maxDuration
          })
          .finally(() => {
            polling = false;
          });
      }, pollIntervalMs);

      const keepAliveTimer = setInterval(() => {
        if (!closed && !reply.raw.writableEnded) {
          reply.raw.write(": ping\n\n");
        }
      }, 15_000);

      const maxTimer = setTimeout(cleanup, maxDurationMs);
      request.raw.on("close", cleanup);
    });
  });
}
