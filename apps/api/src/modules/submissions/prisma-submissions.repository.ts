import type { Prisma, PrismaClient } from "@prisma/client";
import type {
  EvidenceLine,
  JudgeResultPayload,
  JudgeTestCaseVerdict,
  TaDecision,
} from "@leetkob/contracts";
import { selectRandomPassSample } from "../../domain/pass-sampler.js";
import type {
  CheckRunRecordInput,
  CreateLabInput,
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
      include: { testResults: true },
    });
    if (!sub) return null;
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
      totalTests: sub.testResults.length,
      passedTests: sub.testResults.filter((t) => t.verdict === "AC").length,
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
      include: { testResults: true },
    });
    if (!sub) return null;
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
      totalTests: sub.testResults.length,
      passedTests: sub.testResults.filter((t) => t.verdict === "AC").length,
    };
  }

  async listSubmissionsByLab(labId: string, studentId?: string): Promise<SubmissionRecord[]> {
    const subs = await this.prisma.submission.findMany({
      where: { labId, ...(studentId ? { studentId } : {}) },
      include: { testResults: true },
      orderBy: { receivedAt: "desc" },
    });
    return subs.map((sub) => ({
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
      totalTests: sub.testResults.length,
      passedTests: sub.testResults.filter((t) => t.verdict === "AC").length,
    }));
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

  async markLabPublished(labId: string, publishedAt: Date): Promise<{ alreadyPublished: boolean }> {
    const updated = await this.prisma.lab.updateMany({
      where: { id: labId, publishedAt: null },
      data: { publishedAt },
    });
    return { alreadyPublished: updated.count === 0 };
  }
}
