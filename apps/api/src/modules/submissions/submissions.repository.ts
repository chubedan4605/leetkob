import crypto from "node:crypto";
import type {
  AppealStatus,
  CheckerProposalItem,
  EvidenceLine,
  JudgeResultPayload,
  JudgeTestCaseVerdict,
  JudgeVerdict,
  TaDecision,
  UserRole,
} from "@leetkob/contracts";
import { calculateFinalScore } from "../../domain/grading-rules.js";
import { selectRandomPassSample } from "../../domain/pass-sampler.js";

export interface AuthPrincipal {
  userId: string;
  role: UserRole;
}

export interface LabTestCaseRecord {
  testCaseId: string;
  orderIndex: number;
  input: string;
  expectedOutput: string;
  isSample: boolean;
}

export interface LabConstraintRecord {
  id: string;
  code?: string;
  type?: "FORBIDDEN_LIST" | "SEMANTIC";
  description: string;
  deduction: number;
}

export interface CreateLabInput {
  classId: string;
  title: string;
  statementMd: string;
  opensAt: Date;
  dueAt: Date;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  maxCostUsd?: number;
  testCases: Array<{
    orderIndex: number;
    input: string;
    expectedOutput: string;
    isSample: boolean;
  }>;
  constraints: Array<{
    code: string;
    type: "FORBIDDEN_LIST" | "SEMANTIC";
    description: string;
    deduction: number;
  }>;
}

export interface LabRecord {
  id: string;
  classId: string;
  title: string;
  statementMd?: string;
  opensAt: Date;
  dueAt: Date;
  publishedAt: Date | null;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  maxCostUsd?: number;
  spentCostUsd?: number;
  testCases?: LabTestCaseRecord[];
  constraints?: LabConstraintRecord[];
}

export interface ReviewQueueFindingRecord extends CheckerProposalItem {
  id: string;
  labId: string;
  submissionId: string;
  studentId: string;
  constraintCode?: string;
  constraintText?: string;
  deduction?: number;
  sourceCode?: string;
  model: string;
  promptVersion: string;
  isSampledPass: boolean;
  taDecision: TaDecision;
  reviewedById?: string | null;
  reviewedAt?: Date | null;
  createdAt: Date;
}

export interface CheckRunRecordInput {
  submissionId: string;
  labId: string;
  model: string;
  promptVersion: string;
  sanitizedSource: string;
  rawResponseJson: unknown;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface SubmissionTestResultSummary {
  orderIndex: number;
  verdict: JudgeTestCaseVerdict["verdict"];
  cpuTimeMs: number;
  memoryKb: number;
}

export interface SubmissionRecord {
  id: string;
  labId: string;
  studentId: string;
  idempotencyKey: string;
  sourceCode: string;
  codeSha256: string;
  codeByteLength: number;
  verdict: JudgeVerdict;
  compileMessage?: string | null;
  isCounted: boolean;
  receivedAt: Date;
  judgedAt?: Date | null;
  passedTests?: number;
  totalTests?: number;
  testResults?: SubmissionTestResultSummary[];
}

export interface GradeRecord {
  id: string;
  labId: string;
  submissionId: string;
  studentId: string;
  finalScore: number;
  isManualOverride: boolean;
  overrideReason: string | null;
  updatedAt: Date;
}

export interface AppealRecord {
  id: string;
  findingId: string;
  labId: string;
  submissionId: string;
  studentId: string;
  studentEmail?: string | null;
  studentName?: string | null;
  constraintCode: string;
  constraintText: string;
  deduction: number;
  evidence: EvidenceLine[];
  studentReason: string;
  status: AppealStatus;
  taResponse: string | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface AuditLogRecord {
  id: string;
  actorId: string;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  reason: string | null;
  createdAt: Date;
}

export interface SavedVerdictRecord {
  submissionId: string;
  overallVerdict: JudgeResultPayload["overallVerdict"];
  compileMessage?: string;
  testResults: JudgeResultPayload["testResults"];
  savedAt: Date;
}

export interface SubmissionsRepository {
  findLabById(labId: string): Promise<LabRecord | null>;
  createLab(input: CreateLabInput): Promise<LabRecord>;
  listLabsByClassIds(classIds: string[]): Promise<LabRecord[]>;
  listAllLabs(): Promise<LabRecord[]>;
  isClassMember(classId: string, userId: string, role: "TA" | "STUDENT"): Promise<boolean>;
  findByIdempotencyKey(
    labId: string,
    studentId: string,
    idempotencyKey: string,
  ): Promise<SubmissionRecord | null>;
  createCountedSubmission(input: {
    labId: string;
    studentId: string;
    idempotencyKey: string;
    sourceCode: string;
    codeSha256: string;
    codeByteLength: number;
    receivedAt: Date;
  }): Promise<SubmissionRecord>;
  findSubmissionById(submissionId: string): Promise<SubmissionRecord | null>;
  listSubmissionsByLab(labId: string, studentId?: string): Promise<SubmissionRecord[]>;
  saveJudgeResultOnce(
    result: JudgeResultPayload,
  ): Promise<{ inserted: boolean; record: SavedVerdictRecord }>;
  findSavedJudgeResult(submissionId: string): Promise<SavedVerdictRecord | null>;
  recordCheckRunAndSpend(input: CheckRunRecordInput): Promise<void>;
  saveReviewQueueFindings(
    findings: Omit<ReviewQueueFindingRecord, "id" | "createdAt">[],
  ): Promise<ReviewQueueFindingRecord[]>;
  listReviewQueueByLab(labId: string): Promise<ReviewQueueFindingRecord[]>;
  ensurePassSamplingForLab(labId: string, rng?: () => number): Promise<string[]>;
  findReviewFindingById(findingId: string): Promise<ReviewQueueFindingRecord | null>;
  updateReviewFindingDecision(input: {
    findingId: string;
    taUserId: string;
    decision: TaDecision;
    evidenceLine?: number;
    decidedAt: Date;
  }): Promise<ReviewQueueFindingRecord | null>;
  countPendingReviewItems(labId: string): Promise<number>;
  /**
   * Counted submissions of the lab that are not finished for grading: no checker findings yet and
   * either still `PENDING`/`RUNNING` at the judge, or `AC` in a lab with active constraints
   * (the checker has not stored its findings). A submission with findings is finished.
   */
  countUnfinishedCountedSubmissions(labId: string): Promise<number>;
  closeLabEarly(labId: string, actorId: string, closedAt: Date): Promise<LabRecord | null>;
  markLabPublished(
    labId: string,
    publishedAt: Date,
    actorId?: string,
  ): Promise<{ alreadyPublished: boolean; publishedAt: Date; gradedCount: number }>;
  findGradeBySubmissionId(submissionId: string): Promise<GradeRecord | null>;
  listGradesByLab(labId: string): Promise<GradeRecord[]>;
  findAppealById(appealId: string): Promise<AppealRecord | null>;
  findAppealByFindingId(findingId: string): Promise<AppealRecord | null>;
  listAppealsByLab(labId: string): Promise<AppealRecord[]>;
  listAppealsBySubmission(submissionId: string): Promise<AppealRecord[]>;
  createAppeal(input: {
    findingId: string;
    studentId: string;
    studentReason: string;
    createdAt: Date;
  }): Promise<AppealRecord>;
  resolveAppeal(input: {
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
  } | null>;
  overrideSubmissionGrade(input: {
    labId: string;
    submissionId: string;
    taUserId: string;
    finalScore: number;
    reason: string;
    overriddenAt: Date;
  }): Promise<{ grade: GradeRecord; oldScore: number | null } | null>;
  listAuditLogsForEntity(entityType: string, entityId: string): Promise<AuditLogRecord[]>;
}

/**
 * Deterministic in-memory repository used for fast CI Contract Tests & local dev bootstrap.
 */
export class InMemorySubmissionsRepository implements SubmissionsRepository {
  public readonly labs = new Map<string, LabRecord>();
  public readonly memberships = new Set<string>(); // `${classId}:${userId}:${role}`
  public readonly submissions = new Map<string, SubmissionRecord>();
  public readonly judgeResults = new Map<string, SavedVerdictRecord>();
  public readonly verdictWriteCounts = new Map<string, number>();
  public readonly reviewFindings = new Map<string, ReviewQueueFindingRecord>();
  public readonly pendingReviewCounts = new Map<string, number>();
  public readonly grades = new Map<string, GradeRecord>(); // keyed by submissionId
  public readonly appeals = new Map<string, AppealRecord>(); // keyed by appealId
  public readonly auditLogs: AuditLogRecord[] = [];
  public readonly userDirectory = new Map<string, { fullName: string; email: string }>();

  seedLab(lab: LabRecord): void {
    this.labs.set(lab.id, lab);
  }

  seedMember(classId: string, userId: string, role: "TA" | "STUDENT"): void {
    this.memberships.add(`${classId}:${userId}:${role}`);
  }

  seedUserDirectory(userId: string, fullName: string, email: string): void {
    this.userDirectory.set(userId, { fullName, email });
  }

  setPendingReviews(labId: string, count: number): void {
    this.pendingReviewCounts.set(labId, count);
  }

  async findLabById(labId: string): Promise<LabRecord | null> {
    return this.labs.get(labId) ?? null;
  }

  async createLab(input: CreateLabInput): Promise<LabRecord> {
    const labId = crypto.randomUUID();
    const record: LabRecord = {
      id: labId,
      classId: input.classId,
      title: input.title,
      statementMd: input.statementMd,
      opensAt: input.opensAt,
      dueAt: input.dueAt,
      publishedAt: null,
      cpuTimeLimitSeconds: input.cpuTimeLimitSeconds,
      memoryLimitMb: input.memoryLimitMb,
      maxCostUsd: input.maxCostUsd ?? 1.0,
      spentCostUsd: 0.0,
      testCases: input.testCases.map((tc) => ({
        testCaseId: crypto.randomUUID(),
        orderIndex: tc.orderIndex,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        isSample: tc.isSample,
      })),
      constraints: input.constraints.map((c) => ({
        id: c.code,
        code: c.code,
        type: c.type,
        description: c.description,
        deduction: c.deduction,
      })),
    };
    this.labs.set(labId, record);
    return record;
  }

  async listLabsByClassIds(classIds: string[]): Promise<LabRecord[]> {
    const allowed = new Set(classIds);
    return [...this.labs.values()].filter((lab) => allowed.has(lab.classId));
  }

  async listAllLabs(): Promise<LabRecord[]> {
    return [...this.labs.values()];
  }

  async isClassMember(classId: string, userId: string, role: "TA" | "STUDENT"): Promise<boolean> {
    return this.memberships.has(`${classId}:${userId}:${role}`);
  }

  async findByIdempotencyKey(
    labId: string,
    studentId: string,
    idempotencyKey: string,
  ): Promise<SubmissionRecord | null> {
    for (const sub of this.submissions.values()) {
      if (
        sub.labId === labId &&
        sub.studentId === studentId &&
        sub.idempotencyKey === idempotencyKey
      ) {
        return sub;
      }
    }
    return null;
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
    // Theo FAQ-02: Bài mới nhất trước hạn trở thành bài được tính (isCounted = true)
    for (const existing of this.submissions.values()) {
      if (existing.labId === input.labId && existing.studentId === input.studentId) {
        existing.isCounted = false;
      }
    }

    const record: SubmissionRecord = {
      id: crypto.randomUUID(),
      labId: input.labId,
      studentId: input.studentId,
      idempotencyKey: input.idempotencyKey,
      sourceCode: input.sourceCode,
      codeSha256: input.codeSha256,
      codeByteLength: input.codeByteLength,
      verdict: "PENDING",
      isCounted: true,
      receivedAt: input.receivedAt,
    };
    this.submissions.set(record.id, record);
    return record;
  }

  async findSubmissionById(submissionId: string): Promise<SubmissionRecord | null> {
    return this.submissions.get(submissionId) ?? null;
  }

  async listSubmissionsByLab(labId: string, studentId?: string): Promise<SubmissionRecord[]> {
    return [...this.submissions.values()]
      .filter((s) => s.labId === labId && (!studentId || s.studentId === studentId))
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  }

  /**
   * Exactly-once persistence keyed by `submissionId` (PA#3 T06).
   * Duplicate deliveries from worker restarts or retries are safely ignored.
   */
  async saveJudgeResultOnce(
    result: JudgeResultPayload,
  ): Promise<{ inserted: boolean; record: SavedVerdictRecord }> {
    const existing = this.judgeResults.get(result.submissionId);
    if (existing) {
      return { inserted: false, record: existing };
    }

    const record: SavedVerdictRecord = {
      submissionId: result.submissionId,
      overallVerdict: result.overallVerdict,
      compileMessage: result.compileMessage,
      testResults: result.testResults,
      savedAt: new Date(result.completedAt),
    };
    this.judgeResults.set(result.submissionId, record);
    this.verdictWriteCounts.set(
      result.submissionId,
      (this.verdictWriteCounts.get(result.submissionId) ?? 0) + 1,
    );

    const submission = this.submissions.get(result.submissionId);
    if (submission) {
      submission.verdict = result.overallVerdict;
      submission.compileMessage = result.compileMessage ?? null;
      submission.judgedAt = record.savedAt;
      submission.totalTests = result.testResults.length;
      submission.passedTests = result.testResults.filter((t) => t.verdict === "AC").length;
      submission.testResults = result.testResults
        .slice()
        .sort((a, b) => a.orderIndex - b.orderIndex)
        .map((t) => ({
          orderIndex: t.orderIndex,
          verdict: t.verdict,
          cpuTimeMs: t.cpuTimeMs,
          memoryKb: t.memoryKb,
        }));
    }

    return { inserted: true, record };
  }

  async findSavedJudgeResult(submissionId: string): Promise<SavedVerdictRecord | null> {
    return this.judgeResults.get(submissionId) ?? null;
  }

  async recordCheckRunAndSpend(input: CheckRunRecordInput): Promise<void> {
    const lab = this.labs.get(input.labId);
    if (lab) {
      lab.spentCostUsd = Number(((lab.spentCostUsd ?? 0) + input.costUsd).toFixed(6));
    }
  }

  async saveReviewQueueFindings(
    findings: Omit<ReviewQueueFindingRecord, "id" | "createdAt">[],
  ): Promise<ReviewQueueFindingRecord[]> {
    const saved: ReviewQueueFindingRecord[] = [];
    for (const item of findings) {
      const dedupKey = `${item.submissionId}:${item.constraintId}`;
      const existing = this.reviewFindings.get(dedupKey);
      if (existing) {
        saved.push(existing);
        continue;
      }
      const lab = this.labs.get(item.labId);
      const constraint = lab?.constraints?.find(
        (c) => c.id === item.constraintId || c.code === item.constraintId,
      );
      const sub = this.submissions.get(item.submissionId);
      const record: ReviewQueueFindingRecord = {
        ...item,
        constraintCode:
          item.constraintCode ?? constraint?.code ?? constraint?.id ?? item.constraintId,
        constraintText: item.constraintText ?? constraint?.description,
        deduction: item.deduction ?? constraint?.deduction,
        sourceCode: item.sourceCode ?? sub?.sourceCode,
        id: crypto.randomUUID(),
        createdAt: new Date(),
      };
      this.reviewFindings.set(dedupKey, record);
      saved.push(record);
    }
    return saved;
  }

  async listReviewQueueByLab(labId: string): Promise<ReviewQueueFindingRecord[]> {
    const items: ReviewQueueFindingRecord[] = [];
    for (const f of this.reviewFindings.values()) {
      if (f.labId === labId) {
        items.push(f);
      }
    }
    return items;
  }

  /**
   * Theo Brief Sec. 3, FAQ-10 & PA#4 Criterion 4:
   * Đảm bảo đúng ceil(10%) các verdict `pass` trong lab được server chọn ngẫu nhiên
   * vào hàng chờ duyệt TA (`isSampledPass = true`, `taDecision = "PENDING"`).
   */
  async ensurePassSamplingForLab(labId: string, rng?: () => number): Promise<string[]> {
    const passFindings = Array.from(this.reviewFindings.values())
      .filter((f) => f.labId === labId && f.verdict === "pass")
      .sort((a, b) => a.id.localeCompare(b.id));

    const alreadySampledCount = passFindings.filter((f) => f.isSampledPass).length;
    const unsampledPassIds = passFindings.filter((f) => !f.isSampledPass).map((f) => f.id);

    const newlySampledIds = selectRandomPassSample({
      unsampledPassIds,
      alreadySampledCount,
      totalPassCount: passFindings.length,
      rng,
    });

    if (newlySampledIds.length === 0) {
      return [];
    }

    const picked = new Set(newlySampledIds);
    for (const f of passFindings) {
      if (picked.has(f.id)) {
        f.isSampledPass = true;
        f.taDecision = "PENDING";
      }
    }
    return newlySampledIds;
  }

  async findReviewFindingById(findingId: string): Promise<ReviewQueueFindingRecord | null> {
    for (const f of this.reviewFindings.values()) {
      if (f.id === findingId) {
        return f;
      }
    }
    return null;
  }

  async updateReviewFindingDecision(input: {
    findingId: string;
    taUserId: string;
    decision: TaDecision;
    evidenceLine?: number;
    decidedAt: Date;
  }): Promise<ReviewQueueFindingRecord | null> {
    for (const f of this.reviewFindings.values()) {
      if (f.id === input.findingId) {
        f.taDecision = input.decision;
        f.reviewedById = input.taUserId;
        f.reviewedAt = input.decidedAt;
        if (input.evidenceLine !== undefined && f.sourceCode) {
          const lines = f.sourceCode.split(/\r?\n/);
          const text = lines[input.evidenceLine - 1]?.trim();
          if (text && !f.evidence.some((e) => e.line === input.evidenceLine)) {
            f.evidence = [...f.evidence, { line: input.evidenceLine, text }];
          }
        }
        return f;
      }
    }
    return null;
  }

  async countPendingReviewItems(labId: string): Promise<number> {
    let pendingFromFindings = 0;
    for (const f of this.reviewFindings.values()) {
      if (f.labId === labId && f.taDecision === "PENDING") {
        pendingFromFindings++;
      }
    }
    const manualCount = this.pendingReviewCounts.get(labId) ?? 0;
    return Math.max(pendingFromFindings, manualCount);
  }

  async countUnfinishedCountedSubmissions(labId: string): Promise<number> {
    const hasConstraints = (this.labs.get(labId)?.constraints?.length ?? 0) > 0;
    const checked = new Set<string>();
    for (const f of this.reviewFindings.values()) {
      if (f.labId === labId) checked.add(f.submissionId);
    }
    let count = 0;
    for (const sub of this.submissions.values()) {
      if (sub.labId !== labId || !sub.isCounted || checked.has(sub.id)) continue;
      const judging = sub.verdict === "PENDING" || sub.verdict === "RUNNING";
      const awaitingChecker = sub.verdict === "AC" && hasConstraints;
      if (judging || awaitingChecker) count++;
    }
    return count;
  }

  async closeLabEarly(labId: string, actorId: string, closedAt: Date): Promise<LabRecord | null> {
    const lab = this.labs.get(labId);
    if (!lab) return null;
    const oldDueAt = lab.dueAt;
    const targetDueAt = new Date(closedAt.getTime() - 1000);
    if (lab.dueAt.getTime() > targetDueAt.getTime()) {
      lab.dueAt = targetDueAt;
    }
    const actor = this.userDirectory.get(actorId);
    this.auditLogs.push({
      id: crypto.randomUUID(),
      actorId,
      actorName: actor?.fullName ?? null,
      action: "LAB_CLOSED_EARLY",
      entityType: "Lab",
      entityId: labId,
      beforeJson: { dueAt: oldDueAt.toISOString() },
      afterJson: { dueAt: lab.dueAt.toISOString() },
      reason: "TA closed lab submissions early.",
      createdAt: closedAt,
    });
    return lab;
  }

  private computeSubmissionScore(sub: SubmissionRecord): number {
    const confirmedDeductions: Array<{ constraintId: string; deduction: number }> = [];
    for (const f of this.reviewFindings.values()) {
      if (f.submissionId === sub.id && f.taDecision === "APPROVED_VIOLATION") {
        confirmedDeductions.push({
          constraintId: f.constraintCode ?? f.constraintId,
          deduction: f.deduction ?? 0,
        });
      }
    }
    return calculateFinalScore({ verdict: sub.verdict, confirmedDeductions });
  }

  async markLabPublished(
    labId: string,
    publishedAt: Date,
    actorId?: string,
  ): Promise<{ alreadyPublished: boolean; publishedAt: Date; gradedCount: number }> {
    const lab = this.labs.get(labId);
    if (!lab) {
      throw new Error("Lab not found");
    }
    if (lab.publishedAt !== null) {
      return { alreadyPublished: true, publishedAt: lab.publishedAt, gradedCount: 0 };
    }

    let gradedCount = 0;
    for (const sub of this.submissions.values()) {
      if (sub.labId !== labId || !sub.isCounted) continue;
      const finalScore = this.computeSubmissionScore(sub);
      const existing = this.grades.get(sub.id);
      const record: GradeRecord = {
        id: existing?.id ?? crypto.randomUUID(),
        labId,
        submissionId: sub.id,
        studentId: sub.studentId,
        finalScore,
        isManualOverride: false,
        overrideReason: null,
        updatedAt: publishedAt,
      };
      this.grades.set(sub.id, record);
      gradedCount++;
    }

    lab.publishedAt = publishedAt;
    if (actorId) {
      const actor = this.userDirectory.get(actorId);
      this.auditLogs.push({
        id: crypto.randomUUID(),
        actorId,
        actorName: actor?.fullName ?? null,
        action: "LAB_PUBLISHED",
        entityType: "Lab",
        entityId: labId,
        beforeJson: { publishedAt: null },
        afterJson: { publishedAt: publishedAt.toISOString(), gradedCount },
        reason: null,
        createdAt: publishedAt,
      });
    }
    return { alreadyPublished: false, publishedAt, gradedCount };
  }

  async findGradeBySubmissionId(submissionId: string): Promise<GradeRecord | null> {
    return this.grades.get(submissionId) ?? null;
  }

  async listGradesByLab(labId: string): Promise<GradeRecord[]> {
    return [...this.grades.values()].filter((g) => g.labId === labId);
  }

  async findAppealById(appealId: string): Promise<AppealRecord | null> {
    return this.appeals.get(appealId) ?? null;
  }

  async findAppealByFindingId(findingId: string): Promise<AppealRecord | null> {
    for (const a of this.appeals.values()) {
      if (a.findingId === findingId) return a;
    }
    return null;
  }

  async listAppealsByLab(labId: string): Promise<AppealRecord[]> {
    return [...this.appeals.values()]
      .filter((a) => a.labId === labId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listAppealsBySubmission(submissionId: string): Promise<AppealRecord[]> {
    return [...this.appeals.values()]
      .filter((a) => a.submissionId === submissionId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async createAppeal(input: {
    findingId: string;
    studentId: string;
    studentReason: string;
    createdAt: Date;
  }): Promise<AppealRecord> {
    const finding = await this.findReviewFindingById(input.findingId);
    if (!finding) {
      throw new Error("Finding not found");
    }
    const student = this.userDirectory.get(input.studentId);
    const record: AppealRecord = {
      id: crypto.randomUUID(),
      findingId: input.findingId,
      labId: finding.labId,
      submissionId: finding.submissionId,
      studentId: input.studentId,
      studentEmail: student?.email ?? null,
      studentName: student?.fullName ?? null,
      constraintCode: finding.constraintCode ?? finding.constraintId,
      constraintText: finding.constraintText ?? "",
      deduction: finding.deduction ?? 0,
      evidence: finding.evidence,
      studentReason: input.studentReason,
      status: "PENDING",
      taResponse: null,
      resolvedById: null,
      resolvedByName: null,
      createdAt: input.createdAt,
      resolvedAt: null,
    };
    this.appeals.set(record.id, record);
    this.auditLogs.push({
      id: crypto.randomUUID(),
      actorId: input.studentId,
      actorName: student?.fullName ?? null,
      action: "APPEAL_CREATED",
      entityType: "Appeal",
      entityId: record.id,
      beforeJson: null,
      afterJson: {
        findingId: input.findingId,
        submissionId: finding.submissionId,
        constraintCode: record.constraintCode,
      },
      reason: input.studentReason,
      createdAt: input.createdAt,
    });
    return record;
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
    const appeal = this.appeals.get(input.appealId);
    if (!appeal) return null;

    const ta = this.userDirectory.get(input.taUserId);
    appeal.status = input.decision;
    appeal.taResponse = input.reason;
    appeal.resolvedById = input.taUserId;
    appeal.resolvedByName = ta?.fullName ?? null;
    appeal.resolvedAt = input.resolvedAt;

    const sub = this.submissions.get(appeal.submissionId);
    let grade = this.grades.get(appeal.submissionId) ?? null;
    const oldScore = grade?.finalScore ?? null;
    let newScore = oldScore;

    if (input.decision === "ACCEPTED") {
      const finding = await this.findReviewFindingById(appeal.findingId);
      if (finding) {
        finding.taDecision = "REJECTED";
        finding.reviewedById = input.taUserId;
        finding.reviewedAt = input.resolvedAt;
      }
      if (sub) {
        newScore = this.computeSubmissionScore(sub);
        grade = {
          id: grade?.id ?? crypto.randomUUID(),
          labId: appeal.labId,
          submissionId: sub.id,
          studentId: sub.studentId,
          finalScore: newScore,
          isManualOverride: false,
          overrideReason: null,
          updatedAt: input.resolvedAt,
        };
        this.grades.set(sub.id, grade);
      }
    }

    this.auditLogs.push({
      id: crypto.randomUUID(),
      actorId: input.taUserId,
      actorName: ta?.fullName ?? null,
      action: input.decision === "ACCEPTED" ? "APPEAL_ACCEPTED" : "APPEAL_REJECTED",
      entityType: "Submission",
      entityId: appeal.submissionId,
      beforeJson: { appealStatus: "PENDING", finalScore: oldScore },
      afterJson: {
        appealId: appeal.id,
        appealStatus: input.decision,
        constraintCode: appeal.constraintCode,
        finalScore: newScore,
      },
      reason: input.reason,
      createdAt: input.resolvedAt,
    });

    return { appeal, grade, oldScore, newScore };
  }

  async overrideSubmissionGrade(input: {
    labId: string;
    submissionId: string;
    taUserId: string;
    finalScore: number;
    reason: string;
    overriddenAt: Date;
  }): Promise<{ grade: GradeRecord; oldScore: number | null } | null> {
    const sub = this.submissions.get(input.submissionId);
    if (!sub || sub.labId !== input.labId) return null;

    const existing = this.grades.get(sub.id) ?? null;
    const oldScore = existing?.finalScore ?? null;
    const normalizedScore = calculateFinalScore({
      verdict: sub.verdict,
      confirmedDeductions: [],
      manualOverride: { score: input.finalScore, reason: input.reason },
    });

    const grade: GradeRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      labId: input.labId,
      submissionId: sub.id,
      studentId: sub.studentId,
      finalScore: normalizedScore,
      isManualOverride: true,
      overrideReason: input.reason,
      updatedAt: input.overriddenAt,
    };
    this.grades.set(sub.id, grade);

    const ta = this.userDirectory.get(input.taUserId);
    this.auditLogs.push({
      id: crypto.randomUUID(),
      actorId: input.taUserId,
      actorName: ta?.fullName ?? null,
      action: "GRADE_MANUAL_OVERRIDE",
      entityType: "Submission",
      entityId: sub.id,
      beforeJson: { finalScore: oldScore },
      afterJson: { finalScore: normalizedScore, isManualOverride: true },
      reason: input.reason,
      createdAt: input.overriddenAt,
    });

    return { grade, oldScore };
  }

  async listAuditLogsForEntity(entityType: string, entityId: string): Promise<AuditLogRecord[]> {
    return this.auditLogs
      .filter((l) => l.entityType === entityType && l.entityId === entityId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
}
