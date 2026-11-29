import crypto from "node:crypto";
import type { JudgeResultPayload, JudgeVerdict, UserRole } from "@leetkob/contracts";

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

export interface LabRecord {
  id: string;
  classId: string;
  title: string;
  opensAt: Date;
  dueAt: Date;
  publishedAt: Date | null;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  testCases?: LabTestCaseRecord[];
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
  isCounted: boolean;
  receivedAt: Date;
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
  saveJudgeResultOnce(
    result: JudgeResultPayload,
  ): Promise<{ inserted: boolean; record: SavedVerdictRecord }>;
  findSavedJudgeResult(submissionId: string): Promise<SavedVerdictRecord | null>;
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
    }

    return { inserted: true, record };
  }

  async findSavedJudgeResult(submissionId: string): Promise<SavedVerdictRecord | null> {
    return this.judgeResults.get(submissionId) ?? null;
  }

  async countPendingReviewItems(labId: string): Promise<number> {
    return this.pendingReviewCounts.get(labId) ?? 0;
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
