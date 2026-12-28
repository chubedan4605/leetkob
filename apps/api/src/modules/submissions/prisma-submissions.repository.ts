import type { Prisma, PrismaClient } from "@prisma/client";
import type {
  EvidenceLine,
  JudgeResultPayload,
  JudgeTestCaseVerdict,
  TaDecision,
} from "@leetkob/contracts";
import { calculateFinalScore } from "../../domain/grading-rules.js";
import { selectRandomPassSample } from "../../domain/pass-sampler.js";
import type {
  AppealRecord,
  AuditLogRecord,
  CheckRunRecordInput,
  CreateLabInput,
  GradeRecord,
  LabRecord,
  ReviewQueueFindingRecord,
  SavedVerdictRecord,
  SubmissionRecord,
  SubmissionsRepository,
} from "./submissions.repository.js";

function mapPrismaLab(lab: {
  id: string;
  classId: string;
  title: string;
  statementMd: string;
  opensAt: Date;
  dueAt: Date;
  publishedAt: Date | null;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  maxCostUsd: number;
  spentCostUsd: number;
  testCases: Array<{
    id: string;
    orderIndex: number;
    inputText: string;
    outputText: string;
    isSample: boolean;
  }>;
  constraints: Array<{
    id: string;
    code: string;
    type: "FORBIDDEN_LIST" | "SEMANTIC";
    description: string;
    deduction: number;
    isDeleted: boolean;
  }>;
}): LabRecord {
  return {
    id: lab.id,
    classId: lab.classId,
    title: lab.title,
    statementMd: lab.statementMd,
    opensAt: lab.opensAt,
    dueAt: lab.dueAt,
    publishedAt: lab.publishedAt,
    cpuTimeLimitSeconds: lab.cpuTimeLimitSeconds,
    memoryLimitMb: lab.memoryLimitMb,
    maxCostUsd: lab.maxCostUsd,
    spentCostUsd: lab.spentCostUsd,
    testCases: lab.testCases
      .slice()
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .map((tc) => ({
        testCaseId: tc.id,
        orderIndex: tc.orderIndex,
        input: tc.inputText,
        expectedOutput: tc.outputText,
        isSample: tc.isSample,
      })),
    constraints: lab.constraints
      .filter((c) => !c.isDeleted)
      .map((c) => ({
        id: c.code,
        code: c.code,
        type: c.type,
        description: c.description,
        deduction: c.deduction,
      })),
  };
}

function parseEvidenceJson(raw: Prisma.JsonValue): EvidenceLine[] {
  if (!Array.isArray(raw)) return [];
  const items: EvidenceLine[] = [];
  for (const el of raw) {
    if (
      el &&
      typeof el === "object" &&
      "line" in el &&
      "text" in el &&
      typeof (el as { line: unknown }).line === "number" &&
      typeof (el as { text: unknown }).text === "string"
    ) {
      items.push({
        line: (el as { line: number }).line,
        text: (el as { text: string }).text,
      });
    }
  }
  return items;
}

export class PrismaSubmissionsRepository implements SubmissionsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findLabById(labId: string): Promise<LabRecord | null> {
    const lab = await this.prisma.lab.findUnique({
      where: { id: labId },
      include: {
        testCases: { orderBy: { orderIndex: "asc" } },
        constraints: { where: { isDeleted: false }, orderBy: { code: "asc" } },
      },
    });
    return lab ? mapPrismaLab(lab) : null;
  }

  async createLab(input: CreateLabInput): Promise<LabRecord> {
    const created = await this.prisma.lab.create({
      data: {
        classId: input.classId,
        title: input.title,
        statementMd: input.statementMd,
        opensAt: input.opensAt,
        dueAt: input.dueAt,
        cpuTimeLimitSeconds: input.cpuTimeLimitSeconds,
        memoryLimitMb: input.memoryLimitMb,
        maxCostUsd: input.maxCostUsd ?? 1.0,
        testCases: {
          create: input.testCases.map((tc) => ({
            orderIndex: tc.orderIndex,
            inputText: tc.input,
            outputText: tc.expectedOutput,
            inputStorageKey: "",
            outputStorageKey: "",
            isSample: tc.isSample,
          })),
        },
        constraints: {
          create: input.constraints.map((c) => ({
            code: c.code,
            type: c.type,
            description: c.description,
            deduction: c.deduction,
          })),
        },
      },
      include: {
        testCases: { orderBy: { orderIndex: "asc" } },
        constraints: { where: { isDeleted: false }, orderBy: { code: "asc" } },
      },
    });
    return mapPrismaLab(created);
  }

  async listLabsByClassIds(classIds: string[]): Promise<LabRecord[]> {
    if (classIds.length === 0) return [];
    const labs = await this.prisma.lab.findMany({
      where: { classId: { in: classIds } },
      include: {
        testCases: { orderBy: { orderIndex: "asc" } },
        constraints: { where: { isDeleted: false }, orderBy: { code: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    });
    return labs.map(mapPrismaLab);
  }

  async listAllLabs(): Promise<LabRecord[]> {
    const labs = await this.prisma.lab.findMany({
      include: {
        testCases: { orderBy: { orderIndex: "asc" } },
        constraints: { where: { isDeleted: false }, orderBy: { code: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    });
    return labs.map(mapPrismaLab);
  }

  async isClassMember(classId: string, userId: string, role: "TA" | "STUDENT"): Promise<boolean> {
    const membership = await this.prisma.classMember.findUnique({
      where: { classId_userId: { classId, userId } },
      select: { role: true },
    });
    return membership?.role === role;
  }

  async findByIdempotencyKey(
    labId: string,
    studentId: string,
    idempotencyKey: string,
  ): Promise<SubmissionRecord | null> {
    const sub = await this.prisma.submission.findUnique({
      where: { labId_studentId_idempotencyKey: { labId, studentId, idempotencyKey } },
      include: { testResults: { include: { testCase: { select: { orderIndex: true } } } } },
    });
    if (!sub) return null;
    const mappedResults = sub.testResults
      .map((tr) => ({
        orderIndex: tr.testCase.orderIndex,
        verdict: tr.verdict as JudgeTestCaseVerdict["verdict"],
        cpuTimeMs: tr.cpuTimeMs,
        memoryKb: tr.memoryKb,
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex);
    return {
      id: sub.id,
      labId: sub.labId,
      studentId: sub.studentId,
      idempotencyKey: sub.idempotencyKey,
      sourceCode: sub.sourceCode,
      codeSha256: sub.codeSha256,
      codeByteLength: sub.codeByteLength,
      verdict: sub.verdict,
      compileMessage: sub.compileMessage,
      isCounted: sub.isCounted,
      receivedAt: sub.receivedAt,
      judgedAt: sub.judgedAt,
      totalTests: mappedResults.length,
      passedTests: mappedResults.filter((t) => t.verdict === "AC").length,
      testResults: mappedResults,
    };
  }

  async createCountedSubmission(input: {
    labId: string;
    studentId: string;
    idempotencyKey: string;
    sourceCode: string;
    codeSha256: string;
    codeByteLength: number;
    receivedAt: Date;
  }): Promise<SubmissionRecord> {
    // Theo FAQ-02: Bài nộp mới nhất trước hạn trở thành bài được tính (isCounted = true)
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.submission.updateMany({
        where: { labId: input.labId, studentId: input.studentId, isCounted: true },
        data: { isCounted: false },
      });
      return tx.submission.create({
        data: {
          labId: input.labId,
          studentId: input.studentId,
          idempotencyKey: input.idempotencyKey,
          sourceCode: input.sourceCode,
          codeSha256: input.codeSha256,
          codeByteLength: input.codeByteLength,
          verdict: "PENDING",
          isCounted: true,
          receivedAt: input.receivedAt,
        },
      });
    });

    return {
      id: created.id,
      labId: created.labId,
      studentId: created.studentId,
      idempotencyKey: created.idempotencyKey,
      sourceCode: created.sourceCode,
      codeSha256: created.codeSha256,
      codeByteLength: created.codeByteLength,
      verdict: created.verdict,
      compileMessage: created.compileMessage,
      isCounted: created.isCounted,
      receivedAt: created.receivedAt,
      judgedAt: created.judgedAt,
      totalTests: 0,
      passedTests: 0,
    };
  }

  async findSubmissionById(submissionId: string): Promise<SubmissionRecord | null> {
    const sub = await this.prisma.submission.findUnique({
      where: { id: submissionId },
      include: { testResults: { include: { testCase: { select: { orderIndex: true } } } } },
    });
    if (!sub) return null;
    const mappedResults = sub.testResults
      .map((tr) => ({
        orderIndex: tr.testCase.orderIndex,
        verdict: tr.verdict as JudgeTestCaseVerdict["verdict"],
        cpuTimeMs: tr.cpuTimeMs,
        memoryKb: tr.memoryKb,
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex);
    return {
      id: sub.id,
      labId: sub.labId,
      studentId: sub.studentId,
      idempotencyKey: sub.idempotencyKey,
      sourceCode: sub.sourceCode,
      codeSha256: sub.codeSha256,
      codeByteLength: sub.codeByteLength,
      verdict: sub.verdict,
      compileMessage: sub.compileMessage,
      isCounted: sub.isCounted,
      receivedAt: sub.receivedAt,
      judgedAt: sub.judgedAt,
      totalTests: mappedResults.length,
      passedTests: mappedResults.filter((t) => t.verdict === "AC").length,
      testResults: mappedResults,
    };
  }

  async listSubmissionsByLab(labId: string, studentId?: string): Promise<SubmissionRecord[]> {
    const subs = await this.prisma.submission.findMany({
      where: { labId, ...(studentId ? { studentId } : {}) },
      include: { testResults: { include: { testCase: { select: { orderIndex: true } } } } },
      orderBy: { receivedAt: "desc" },
    });
    return subs.map((sub) => {
      const mappedResults = sub.testResults
        .map((tr) => ({
          orderIndex: tr.testCase.orderIndex,
          verdict: tr.verdict as JudgeTestCaseVerdict["verdict"],
          cpuTimeMs: tr.cpuTimeMs,
          memoryKb: tr.memoryKb,
        }))
        .sort((a, b) => a.orderIndex - b.orderIndex);
      return {
        id: sub.id,
        labId: sub.labId,
        studentId: sub.studentId,
        idempotencyKey: sub.idempotencyKey,
        sourceCode: sub.sourceCode,
        codeSha256: sub.codeSha256,
        codeByteLength: sub.codeByteLength,
        verdict: sub.verdict,
        compileMessage: sub.compileMessage,
        isCounted: sub.isCounted,
        receivedAt: sub.receivedAt,
        judgedAt: sub.judgedAt,
        totalTests: mappedResults.length,
        passedTests: mappedResults.filter((t) => t.verdict === "AC").length,
        testResults: mappedResults,
      };
    });
  }

  /**
   * Exactly-once persistence keyed by `submissionId` (PA#3 T06).
   * Uses conditional update (`judgedAt: null`) inside a DB transaction so duplicate
   * judge deliveries after worker restart never overwrite or duplicate verdicts.
   */
  async saveJudgeResultOnce(
    result: JudgeResultPayload,
  ): Promise<{ inserted: boolean; record: SavedVerdictRecord }> {
    const savedAt = new Date(result.completedAt);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.submission.updateMany({
        where: { id: result.submissionId, judgedAt: null },
        data: {
          verdict: result.overallVerdict,
          compileMessage: result.compileMessage ?? null,
          judgedAt: savedAt,
        },
      });

      if (updated.count === 0) {
        const existing = await tx.submission.findUnique({
          where: { id: result.submissionId },
          include: { testResults: { include: { testCase: true } } },
        });
        const existingVerdict =
          existing && existing.verdict !== "PENDING" && existing.verdict !== "RUNNING"
            ? existing.verdict
            : result.overallVerdict;
        return {
          inserted: false,
          record: {
            submissionId: result.submissionId,
            overallVerdict: existingVerdict,
            compileMessage: existing?.compileMessage ?? undefined,
            testResults: (existing?.testResults ?? []).map((tr) => ({
              testCaseId: tr.testCaseId,
              orderIndex: tr.testCase.orderIndex,
              verdict: tr.verdict as JudgeTestCaseVerdict["verdict"],
              cpuTimeMs: tr.cpuTimeMs,
              memoryKb: tr.memoryKb,
            })),
            savedAt: existing?.judgedAt ?? savedAt,
          },
        };
      }

      if (result.testResults.length > 0) {
        await tx.judgeTestResult.createMany({
          data: result.testResults.map((tr) => ({
            submissionId: result.submissionId,
            testCaseId: tr.testCaseId,
            verdict: tr.verdict,
            cpuTimeMs: tr.cpuTimeMs,
            memoryKb: tr.memoryKb,
          })),
          skipDuplicates: true,
        });
      }

      return {
        inserted: true,
        record: {
          submissionId: result.submissionId,
          overallVerdict: result.overallVerdict,
          compileMessage: result.compileMessage,
          testResults: result.testResults,
          savedAt,
        },
      };
    });
  }

  async findSavedJudgeResult(submissionId: string): Promise<SavedVerdictRecord | null> {
    const sub = await this.prisma.submission.findUnique({
      where: { id: submissionId },
      include: { testResults: { include: { testCase: true } } },
    });
    if (!sub || !sub.judgedAt || sub.verdict === "PENDING" || sub.verdict === "RUNNING") {
      return null;
    }
    return {
      submissionId: sub.id,
      overallVerdict: sub.verdict,
      compileMessage: sub.compileMessage ?? undefined,
      testResults: sub.testResults.map((tr) => ({
        testCaseId: tr.testCaseId,
        orderIndex: tr.testCase.orderIndex,
        verdict: tr.verdict as JudgeTestCaseVerdict["verdict"],
        cpuTimeMs: tr.cpuTimeMs,
        memoryKb: tr.memoryKb,
      })),
      savedAt: sub.judgedAt,
    };
  }

  async recordCheckRunAndSpend(input: CheckRunRecordInput): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.checkRun.create({
        data: {
          submissionId: input.submissionId,
          model: input.model,
          promptVersion: input.promptVersion,
          sanitizedSource: input.sanitizedSource,
          rawResponseJson: (input.rawResponseJson ?? {}) as Prisma.InputJsonValue,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          costUsd: input.costUsd,
          latencyMs: input.latencyMs,
        },
      }),
      this.prisma.lab.update({
        where: { id: input.labId },
        data: {
          spentCostUsd: { increment: input.costUsd },
        },
      }),
    ]);
  }

  async saveReviewQueueFindings(
    findings: Omit<ReviewQueueFindingRecord, "id" | "createdAt">[],
  ): Promise<ReviewQueueFindingRecord[]> {
    if (findings.length === 0) return [];
    const saved: ReviewQueueFindingRecord[] = [];

    for (const item of findings) {
      // Resolve constraint DB UUID from either Constraint.id (UUID) or Constraint.code (e.g. "C1")
      const constraint = await this.prisma.constraint.findFirst({
        where: {
          labId: item.labId,
          OR: [
            { code: item.constraintId },
            ...(item.constraintId.length === 36 ? [{ id: item.constraintId }] : []),
          ],
        },
      });
      if (!constraint) continue;

      const row = await this.prisma.finding.upsert({
        where: {
          submissionId_constraintId: {
            submissionId: item.submissionId,
            constraintId: constraint.id,
          },
        },
        update: {},
        create: {
          submissionId: item.submissionId,
          constraintId: constraint.id,
          source: item.source,
          verdict: item.verdict,
          unsureReason: item.unsureReason ?? null,
          evidenceJson: item.evidence as unknown as Prisma.InputJsonValue,
          reason: item.reason,
          isSampledPass: item.isSampledPass,
          taDecision: item.taDecision,
        },
        include: {
          constraint: true,
          submission: true,
        },
      });

      saved.push({
        id: row.id,
        labId: item.labId,
        submissionId: row.submissionId,
        studentId: row.submission.studentId,
        constraintId: row.constraint.code,
        constraintCode: row.constraint.code,
        constraintText: row.constraint.description,
        deduction: row.constraint.deduction,
        sourceCode: row.submission.sourceCode,
        source: row.source,
        verdict: row.verdict,
        unsureReason: row.unsureReason ?? undefined,
        evidence: parseEvidenceJson(row.evidenceJson),
        reason: row.reason,
        model: item.model,
        promptVersion: item.promptVersion,
        isSampledPass: row.isSampledPass,
        taDecision: row.taDecision,
        reviewedById: row.reviewedById,
        reviewedAt: row.reviewedAt,
        createdAt: row.submission.receivedAt,
      });
    }

    return saved;
  }

  async listReviewQueueByLab(labId: string): Promise<ReviewQueueFindingRecord[]> {
    const rows = await this.prisma.finding.findMany({
      where: { submission: { labId } },
      include: {
        constraint: true,
        submission: {
          include: {
            checkRuns: { orderBy: { createdAt: "desc" }, take: 1 },
          },
        },
      },
      orderBy: [{ submission: { receivedAt: "desc" } }, { constraint: { code: "asc" } }],
    });

    return rows.map((row) => {
      const latestRun = row.submission.checkRuns[0];
      return {
        id: row.id,
        labId,
        submissionId: row.submissionId,
        studentId: row.submission.studentId,
        constraintId: row.constraint.code,
        constraintCode: row.constraint.code,
        constraintText: row.constraint.description,
        deduction: row.constraint.deduction,
        sourceCode: row.submission.sourceCode,
        source: row.source,
        verdict: row.verdict,
        unsureReason: row.unsureReason ?? undefined,
        evidence: parseEvidenceJson(row.evidenceJson),
        reason: row.reason,
        model: latestRun?.model ?? "unknown",
        promptVersion: latestRun?.promptVersion ?? "v1",
        isSampledPass: row.isSampledPass,
        taDecision: row.taDecision,
        reviewedById: row.reviewedById,
        reviewedAt: row.reviewedAt,
        createdAt: row.submission.receivedAt,
      };
    });
  }

  async findReviewFindingById(findingId: string): Promise<ReviewQueueFindingRecord | null> {
    const row = await this.prisma.finding.findUnique({
      where: { id: findingId },
      include: {
        constraint: true,
        submission: {
          include: {
            checkRuns: { orderBy: { createdAt: "desc" }, take: 1 },
          },
        },
      },
    });
    if (!row) return null;
    const latestRun = row.submission.checkRuns[0];
    return {
      id: row.id,
      labId: row.submission.labId,
      submissionId: row.submissionId,
      studentId: row.submission.studentId,
      constraintId: row.constraint.code,
      constraintCode: row.constraint.code,
      constraintText: row.constraint.description,
      deduction: row.constraint.deduction,
      sourceCode: row.submission.sourceCode,
      source: row.source,
      verdict: row.verdict,
      unsureReason: row.unsureReason ?? undefined,
      evidence: parseEvidenceJson(row.evidenceJson),
      reason: row.reason,
      model: latestRun?.model ?? "unknown",
      promptVersion: latestRun?.promptVersion ?? "v1",
      isSampledPass: row.isSampledPass,
      taDecision: row.taDecision,
      reviewedById: row.reviewedById,
      reviewedAt: row.reviewedAt,
      createdAt: row.submission.receivedAt,
    };
  }

  async updateReviewFindingDecision(input: {
    findingId: string;
    taUserId: string;
    decision: TaDecision;
    evidenceLine?: number;
    decidedAt: Date;
  }): Promise<ReviewQueueFindingRecord | null> {
    const existing = await this.findReviewFindingById(input.findingId);
    if (!existing) return null;

    let updatedEvidence = existing.evidence;
    if (input.evidenceLine !== undefined && existing.sourceCode) {
      const lines = existing.sourceCode.split(/\r?\n/);
      const text = lines[input.evidenceLine - 1]?.trim();
      if (text && !updatedEvidence.some((e) => e.line === input.evidenceLine)) {
        updatedEvidence = [...updatedEvidence, { line: input.evidenceLine, text }];
      }
    }

    await this.prisma.$transaction([
      this.prisma.finding.update({
        where: { id: input.findingId },
        data: {
          taDecision: input.decision,
          reviewedById: input.taUserId,
          reviewedAt: input.decidedAt,
          evidenceJson: updatedEvidence as unknown as Prisma.InputJsonValue,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorId: input.taUserId,
          action: "TA_REVIEW_DECISION",
          entityType: "Finding",
          entityId: input.findingId,
          beforeJson: { taDecision: existing.taDecision } as Prisma.InputJsonValue,
          afterJson: {
            taDecision: input.decision,
            evidenceLine: input.evidenceLine ?? null,
          } as Prisma.InputJsonValue,
        },
      }),
    ]);

    return {
      ...existing,
      taDecision: input.decision,
      reviewedById: input.taUserId,
      reviewedAt: input.decidedAt,
      evidence: updatedEvidence,
    };
  }

  async countPendingReviewItems(labId: string): Promise<number> {
    return this.prisma.finding.count({
      where: { submission: { labId }, taDecision: "PENDING" },
    });
  }

  async countUnfinishedCountedSubmissions(labId: string): Promise<number> {
    const activeConstraints = await this.prisma.constraint.count({
      where: { labId, isDeleted: false },
    });
    return this.prisma.submission.count({
      where: {
        labId,
        isCounted: true,
        findings: { none: {} },
        OR: [
          { verdict: { in: ["PENDING", "RUNNING"] } },
          ...(activeConstraints > 0 ? [{ verdict: "AC" as const }] : []),
        ],
      },
    });
  }

  /**
   * Theo Brief Sec. 3, FAQ-10 & PA#4 Criterion 4:
   * Đảm bảo đúng ceil(10%) các verdict `pass` của lab được server chọn ngẫu nhiên
   * vào hàng chờ duyệt TA (`isSampledPass = true`, `taDecision = "PENDING"`).
   */
  async ensurePassSamplingForLab(labId: string, rng?: () => number): Promise<string[]> {
    const passRows = await this.prisma.finding.findMany({
      where: { submission: { labId }, verdict: "pass" },
      select: { id: true, isSampledPass: true },
      orderBy: { id: "asc" },
    });

    const alreadySampledCount = passRows.filter((r) => r.isSampledPass).length;
    const unsampledPassIds = passRows.filter((r) => !r.isSampledPass).map((r) => r.id);

    const newlySampledIds = selectRandomPassSample({
      unsampledPassIds,
      alreadySampledCount,
      totalPassCount: passRows.length,
      rng,
    });

    if (newlySampledIds.length === 0) {
      return [];
    }

    await this.prisma.finding.updateMany({
      where: { id: { in: newlySampledIds }, isSampledPass: false },
      data: { isSampledPass: true, taDecision: "PENDING" },
    });

    return newlySampledIds;
  }

  async closeLabEarly(labId: string, actorId: string, closedAt: Date): Promise<LabRecord | null> {
    const targetDueAt = new Date(closedAt.getTime() - 1000);
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.lab.findUnique({
        where: { id: labId },
        include: {
          testCases: { orderBy: { orderIndex: "asc" } },
          constraints: { where: { isDeleted: false }, orderBy: { code: "asc" } },
        },
      });
      if (!existing) return null;

      const nextDueAt =
        existing.dueAt.getTime() > targetDueAt.getTime() ? targetDueAt : existing.dueAt;
      const saved = await tx.lab.update({
        where: { id: labId },
        data: { dueAt: nextDueAt },
        include: {
          testCases: { orderBy: { orderIndex: "asc" } },
          constraints: { where: { isDeleted: false }, orderBy: { code: "asc" } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          action: "LAB_CLOSED_EARLY",
          entityType: "Lab",
          entityId: labId,
          beforeJson: { dueAt: existing.dueAt.toISOString() } as Prisma.InputJsonValue,
          afterJson: { dueAt: saved.dueAt.toISOString() } as Prisma.InputJsonValue,
          reason: "TA closed lab submissions early.",
        },
      });

      return saved;
    });

    return updated ? mapPrismaLab(updated) : null;
  }

  /**
   * Theo FAQ-04, FAQ-11 & FAQ-12 (PA5-T02):
   * Atomically computes & upserts `Grade` for all counted submissions, sets `lab.publishedAt`,
   * and writes `AuditLog` in a single PostgreSQL transaction (idempotent on replay).
   */
  async markLabPublished(
    labId: string,
    publishedAt: Date,
    actorId?: string,
  ): Promise<{ alreadyPublished: boolean; publishedAt: Date; gradedCount: number }> {
    return this.prisma.$transaction(async (tx) => {
      const lab = await tx.lab.findUnique({ where: { id: labId } });
      if (!lab) {
        throw new Error("Lab not found");
      }
      if (lab.publishedAt !== null) {
        return { alreadyPublished: true, publishedAt: lab.publishedAt, gradedCount: 0 };
      }

      const countedSubs = await tx.submission.findMany({
        where: { labId, isCounted: true },
        include: {
          findings: {
            where: { taDecision: "APPROVED_VIOLATION" },
            include: { constraint: true },
          },
        },
      });

      for (const sub of countedSubs) {
        const finalScore = calculateFinalScore({
          verdict: sub.verdict,
          confirmedDeductions: sub.findings.map((f) => ({
            constraintId: f.constraint.code,
            deduction: f.constraint.deduction,
          })),
        });

        await tx.grade.upsert({
          where: { labId_studentId: { labId, studentId: sub.studentId } },
          update: {
            submissionId: sub.id,
            finalScore,
            isManualOverride: false,
            overrideReason: null,
          },
          create: {
            labId,
            submissionId: sub.id,
            studentId: sub.studentId,
            finalScore,
            isManualOverride: false,
            overrideReason: null,
          },
        });
      }

      await tx.lab.update({
        where: { id: labId },
        data: { publishedAt },
      });

      if (actorId) {
        await tx.auditLog.create({
          data: {
            actorId,
            action: "LAB_PUBLISHED",
            entityType: "Lab",
            entityId: labId,
            beforeJson: { publishedAt: null } as Prisma.InputJsonValue,
            afterJson: {
              publishedAt: publishedAt.toISOString(),
              gradedCount: countedSubs.length,
            } as Prisma.InputJsonValue,
          },
        });
      }

      return { alreadyPublished: false, publishedAt, gradedCount: countedSubs.length };
    });
  }

  async findGradeBySubmissionId(submissionId: string): Promise<GradeRecord | null> {
    const row = await this.prisma.grade.findUnique({ where: { submissionId } });
    if (!row) return null;
    return {
      id: row.id,
      labId: row.labId,
      submissionId: row.submissionId,
      studentId: row.studentId,
      finalScore: row.finalScore,
      isManualOverride: row.isManualOverride,
      overrideReason: row.overrideReason,
      updatedAt: row.updatedAt,
    };
  }

  async listGradesByLab(labId: string): Promise<GradeRecord[]> {
    const rows = await this.prisma.grade.findMany({ where: { labId } });
    return rows.map((row) => ({
      id: row.id,
      labId: row.labId,
      submissionId: row.submissionId,
      studentId: row.studentId,
      finalScore: row.finalScore,
      isManualOverride: row.isManualOverride,
      overrideReason: row.overrideReason,
      updatedAt: row.updatedAt,
    }));
  }

  private async mapAppealsWithResolvers(
    rows: Array<{
      id: string;
      findingId: string;
      studentId: string;
      studentReason: string;
      status: "PENDING" | "ACCEPTED" | "REJECTED";
      taResponse: string | null;
      resolvedById: string | null;
      createdAt: Date;
      resolvedAt: Date | null;
      student: { email: string; fullName: string };
      finding: {
        submissionId: string;
        evidenceJson: Prisma.JsonValue;
        submission: { labId: string };
        constraint: { code: string; description: string; deduction: number };
      };
    }>,
  ): Promise<AppealRecord[]> {
    const resolverIds = [
      ...new Set(rows.map((r) => r.resolvedById).filter((id): id is string => Boolean(id))),
    ];
    const resolverNames = new Map<string, string>();
    if (resolverIds.length > 0) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: resolverIds } },
        select: { id: true, fullName: true },
      });
      for (const u of users) {
        resolverNames.set(u.id, u.fullName);
      }
    }

    return rows.map((row) => ({
      id: row.id,
      findingId: row.findingId,
      labId: row.finding.submission.labId,
      submissionId: row.finding.submissionId,
      studentId: row.studentId,
      studentEmail: row.student.email,
      studentName: row.student.fullName,
      constraintCode: row.finding.constraint.code,
      constraintText: row.finding.constraint.description,
      deduction: row.finding.constraint.deduction,
      evidence: parseEvidenceJson(row.finding.evidenceJson),
      studentReason: row.studentReason,
      status: row.status,
      taResponse: row.taResponse,
      resolvedById: row.resolvedById,
      resolvedByName: row.resolvedById ? (resolverNames.get(row.resolvedById) ?? null) : null,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt,
    }));
  }

  async findAppealById(appealId: string): Promise<AppealRecord | null> {
    const row = await this.prisma.appeal.findUnique({
      where: { id: appealId },
      include: {
        student: { select: { email: true, fullName: true } },
        finding: {
          include: {
            submission: { select: { labId: true } },
            constraint: { select: { code: true, description: true, deduction: true } },
          },
        },
      },
    });
    if (!row) return null;
    const [mapped] = await this.mapAppealsWithResolvers([row]);
    return mapped ?? null;
  }

  async findAppealByFindingId(findingId: string): Promise<AppealRecord | null> {
    const row = await this.prisma.appeal.findUnique({
      where: { findingId },
      include: {
        student: { select: { email: true, fullName: true } },
        finding: {
          include: {
            submission: { select: { labId: true } },
            constraint: { select: { code: true, description: true, deduction: true } },
          },
        },
      },
    });
    if (!row) return null;
    const [mapped] = await this.mapAppealsWithResolvers([row]);
    return mapped ?? null;
  }

  async listAppealsByLab(labId: string): Promise<AppealRecord[]> {
    const rows = await this.prisma.appeal.findMany({
      where: { finding: { submission: { labId } } },
      include: {
        student: { select: { email: true, fullName: true } },
        finding: {
          include: {
            submission: { select: { labId: true } },
            constraint: { select: { code: true, description: true, deduction: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return this.mapAppealsWithResolvers(rows);
  }

  async listAppealsBySubmission(submissionId: string): Promise<AppealRecord[]> {
    const rows = await this.prisma.appeal.findMany({
      where: { finding: { submissionId } },
      include: {
        student: { select: { email: true, fullName: true } },
        finding: {
          include: {
            submission: { select: { labId: true } },
            constraint: { select: { code: true, description: true, deduction: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return this.mapAppealsWithResolvers(rows);
  }

  async createAppeal(input: {
    findingId: string;
    studentId: string;
    studentReason: string;
    createdAt: Date;
  }): Promise<AppealRecord> {
    const created = await this.prisma.$transaction(async (tx) => {
      const appeal = await tx.appeal.create({
        data: {
          findingId: input.findingId,
          studentId: input.studentId,
          studentReason: input.studentReason,
          status: "PENDING",
          createdAt: input.createdAt,
        },
        include: {
          student: { select: { email: true, fullName: true } },
          finding: {
            include: {
              submission: { select: { labId: true } },
              constraint: { select: { code: true, description: true, deduction: true } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: input.studentId,
          action: "APPEAL_CREATED",
          entityType: "Appeal",
          entityId: appeal.id,
          afterJson: {
            findingId: input.findingId,
            submissionId: appeal.finding.submissionId,
            constraintCode: appeal.finding.constraint.code,
          } as Prisma.InputJsonValue,
          reason: input.studentReason,
        },
      });

      return appeal;
    });

    const [mapped] = await this.mapAppealsWithResolvers([created]);
    return mapped!;
  }

  async resolveAppeal(input: {
    appealId: string;
    taUserId: string;
    decision: "ACCEPTED" | "REJECTED";
    reason: string;
    resolvedAt: Date;
  }): Promise<{
    appeal: AppealRecord;
    grade: GradeRecord | null;
    oldScore: number | null;
    newScore: number | null;
  } | null> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.appeal.findUnique({
        where: { id: input.appealId },
        include: {
          student: { select: { email: true, fullName: true } },
          finding: {
            include: {
              submission: { include: { grade: true } },
              constraint: { select: { code: true, description: true, deduction: true } },
            },
          },
        },
      });
      if (!existing) return null;

      const updatedAppeal = await tx.appeal.update({
        where: { id: input.appealId },
        data: {
          status: input.decision,
          taResponse: input.reason,
          resolvedById: input.taUserId,
          resolvedAt: input.resolvedAt,
        },
        include: {
          student: { select: { email: true, fullName: true } },
          finding: {
            include: {
              submission: { select: { labId: true } },
              constraint: { select: { code: true, description: true, deduction: true } },
            },
          },
        },
      });

      const submission = existing.finding.submission;
      const oldScore = submission.grade?.finalScore ?? null;
      let newScore = oldScore;
      let updatedGrade: GradeRecord | null = submission.grade
        ? {
            id: submission.grade.id,
            labId: submission.grade.labId,
            submissionId: submission.grade.submissionId,
            studentId: submission.grade.studentId,
            finalScore: submission.grade.finalScore,
            isManualOverride: submission.grade.isManualOverride,
            overrideReason: submission.grade.overrideReason,
            updatedAt: submission.grade.updatedAt,
          }
        : null;

      if (input.decision === "ACCEPTED") {
        await tx.finding.update({
          where: { id: existing.findingId },
          data: {
            taDecision: "REJECTED",
            reviewedById: input.taUserId,
            reviewedAt: input.resolvedAt,
          },
        });

        const remainingViolations = await tx.finding.findMany({
          where: { submissionId: submission.id, taDecision: "APPROVED_VIOLATION" },
          include: { constraint: true },
        });
        newScore = calculateFinalScore({
          verdict: submission.verdict,
          confirmedDeductions: remainingViolations.map((f) => ({
            constraintId: f.constraint.code,
            deduction: f.constraint.deduction,
          })),
        });

        const savedGrade = await tx.grade.upsert({
          where: { labId_studentId: { labId: submission.labId, studentId: submission.studentId } },
          update: {
            submissionId: submission.id,
            finalScore: newScore,
            isManualOverride: false,
            overrideReason: null,
          },
          create: {
            labId: submission.labId,
            submissionId: submission.id,
            studentId: submission.studentId,
            finalScore: newScore,
            isManualOverride: false,
            overrideReason: null,
          },
        });

        updatedGrade = {
          id: savedGrade.id,
          labId: savedGrade.labId,
          submissionId: savedGrade.submissionId,
          studentId: savedGrade.studentId,
          finalScore: savedGrade.finalScore,
          isManualOverride: savedGrade.isManualOverride,
          overrideReason: savedGrade.overrideReason,
          updatedAt: savedGrade.updatedAt,
        };
      }

      await tx.auditLog.create({
        data: {
          actorId: input.taUserId,
          action: input.decision === "ACCEPTED" ? "APPEAL_ACCEPTED" : "APPEAL_REJECTED",
          entityType: "Submission",
          entityId: submission.id,
          beforeJson: { appealStatus: "PENDING", finalScore: oldScore } as Prisma.InputJsonValue,
          afterJson: {
            appealId: updatedAppeal.id,
            appealStatus: input.decision,
            constraintCode: existing.finding.constraint.code,
            finalScore: newScore,
          } as Prisma.InputJsonValue,
          reason: input.reason,
        },
      });

      return { updatedAppeal, updatedGrade, oldScore, newScore };
    });

    if (!outcome) return null;
    const [mappedAppeal] = await this.mapAppealsWithResolvers([outcome.updatedAppeal]);
    return {
      appeal: mappedAppeal!,
      grade: outcome.updatedGrade,
      oldScore: outcome.oldScore,
      newScore: outcome.newScore,
    };
  }

  async overrideSubmissionGrade(input: {
    labId: string;
    submissionId: string;
    taUserId: string;
    finalScore: number;
    reason: string;
    overriddenAt: Date;
  }): Promise<{ grade: GradeRecord; oldScore: number | null } | null> {
    return this.prisma.$transaction(async (tx) => {
      const sub = await tx.submission.findUnique({
        where: { id: input.submissionId },
        include: { grade: true },
      });
      if (!sub || sub.labId !== input.labId) return null;

      const oldScore = sub.grade?.finalScore ?? null;
      const normalizedScore = calculateFinalScore({
        verdict: sub.verdict,
        confirmedDeductions: [],
        manualOverride: { score: input.finalScore, reason: input.reason },
      });

      const saved = await tx.grade.upsert({
        where: { labId_studentId: { labId: input.labId, studentId: sub.studentId } },
        update: {
          submissionId: sub.id,
          finalScore: normalizedScore,
          isManualOverride: true,
          overrideReason: input.reason,
        },
        create: {
          labId: input.labId,
          submissionId: sub.id,
          studentId: sub.studentId,
          finalScore: normalizedScore,
          isManualOverride: true,
          overrideReason: input.reason,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: input.taUserId,
          action: "GRADE_MANUAL_OVERRIDE",
          entityType: "Submission",
          entityId: sub.id,
          beforeJson: { finalScore: oldScore } as Prisma.InputJsonValue,
          afterJson: {
            finalScore: normalizedScore,
            isManualOverride: true,
          } as Prisma.InputJsonValue,
          reason: input.reason,
        },
      });

      return {
        grade: {
          id: saved.id,
          labId: saved.labId,
          submissionId: saved.submissionId,
          studentId: saved.studentId,
          finalScore: saved.finalScore,
          isManualOverride: saved.isManualOverride,
          overrideReason: saved.overrideReason,
          updatedAt: saved.updatedAt,
        },
        oldScore,
      };
    });
  }

  async listAuditLogsForEntity(entityType: string, entityId: string): Promise<AuditLogRecord[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: { entityType, entityId },
      include: { actor: { select: { fullName: true } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((row) => ({
      id: row.id,
      actorId: row.actorId,
      actorName: row.actor.fullName,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      beforeJson: (row.beforeJson as Record<string, unknown> | null) ?? null,
      afterJson: (row.afterJson as Record<string, unknown> | null) ?? null,
      reason: row.reason,
      createdAt: row.createdAt,
    }));
  }
}
