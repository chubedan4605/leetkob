import crypto from "node:crypto";
import type {
  CheckerProposalItem,
  JudgeResultPayload,
  JudgeVerdict,
  TaDecision,
  UserRole,
} from "@leetkob/contracts";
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
  markLabPublished(labId: string, publishedAt: Date): Promise<{ alreadyPublished: boolean }>;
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

  seedLab(lab: LabRecord): void {
    this.labs.set(lab.id, lab);
  }

  seedMember(classId: string, userId: string, role: "TA" | "STUDENT"): void {
    this.memberships.add(`${classId}:${userId}:${role}`);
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

  async markLabPublished(labId: string, publishedAt: Date): Promise<{ alreadyPublished: boolean }> {
    const lab = this.labs.get(labId);
    if (!lab) {
      throw new Error("Lab not found");
    }
    if (lab.publishedAt !== null) {
      return { alreadyPublished: true };
    }
    lab.publishedAt = publishedAt;
    return { alreadyPublished: false };
  }
}
