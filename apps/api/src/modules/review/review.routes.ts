import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticateRequest } from "../../common/auth.js";
import { ProblemError } from "../../common/problem-error.js";
import type { SubmissionsRepository } from "../submissions/submissions.repository.js";

const FindingIdParamsSchema = z.object({
  findingId: z.string().uuid("findingId must be a valid UUID"),
});

const DecisionBodySchema = z.object({
  decision: z.enum(["APPROVED_VIOLATION", "APPROVED_PASS", "REJECTED"]),
  evidenceLine: z.number().int().positive().optional(),
});

export function registerReviewRoutes(
  app: FastifyInstance,
  deps: {
    repo: SubmissionsRepository;
    clock: () => Date;
    jwtSecret?: string;
  },
): void {
  const authOpts = () => ({ jwtSecret: deps.jwtSecret, now: deps.clock() });

  /**
   * POST /api/v1/findings/:findingId/decision
   * Theo FAQ-01, FAQ-08, FAQ-09 & PA#3 Criterion 5:
   * - Chỉ TA thuộc lớp sở hữu lab mới được duyệt từng đề xuất (TA lớp khác / SV -> 403).
   * - Với mục `unsure` kết luận vi phạm (`APPROVED_VIOLATION`), bắt buộc ghi số dòng bằng chứng (FAQ-09).
   * - Không bao giờ tự đẩy điểm ra sinh viên trước khi TA duyệt hết & Publish (Syllabus Rule).
   */
  app.post("/api/v1/findings/:findingId/decision", async (request, reply) => {
    const now = deps.clock();
    const principal = authenticateRequest(request.headers.authorization, authOpts());
    const { findingId } = FindingIdParamsSchema.parse(request.params);
    const body = DecisionBodySchema.parse(request.body);

    if (principal.role !== "TA" && principal.role !== "ADMIN") {
      throw new ProblemError({
        status: 403,
        typeSlug: "forbidden-class-access",
        title: "Only class TAs may review constraint findings",
        detail: "Students cannot submit review decisions (FAQ-01, FAQ-08).",
        code: "FORBIDDEN_ROLE",
      });
    }

    const finding = await deps.repo.findReviewFindingById(findingId);
    if (!finding) {
      throw new ProblemError({
        status: 404,
        typeSlug: "finding-not-found",
        title: "Review finding not found",
        detail: `No review finding exists with id ${findingId}.`,
        code: "FINDING_NOT_FOUND",
      });
    }

    const lab = await deps.repo.findLabById(finding.labId);
    if (!lab) {
      throw new ProblemError({
        status: 404,
        typeSlug: "lab-not-found",
        title: "Lab not found",
        detail: `Lab ${finding.labId} not found.`,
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
          detail: `TA ${principal.userId} cannot review findings of class ${lab.classId} (FAQ-01).`,
          code: "NOT_CLASS_TA",
        });
      }
    }

    // Theo FAQ-12 & FAQ-13: sau Publish, điểm đã công bố chỉ đổi qua luồng phúc khảo (appeal).
    // Only the counted submission's findings feed the published mark; a superseded one may still be cleared.
    const findingSubmission = await deps.repo.findSubmissionById(finding.submissionId);
    if (lab.publishedAt !== null && findingSubmission?.isCounted !== false) {
      throw new ProblemError({
        status: 409,
        typeSlug: "review-locked-after-publish",
        title: "Review decisions are locked after Publish",
        detail: `Lab ${lab.id} was published at ${lab.publishedAt.toISOString()}; published marks change only through an appeal (FAQ-12, FAQ-13).`,
        code: "REVIEW_LOCKED_AFTER_PUBLISH",
      });
    }

    // Theo FAQ-09: Khi TA kết luận một mục `unsure` là vi phạm, bắt buộc chỉ ra dòng bằng chứng
    if (
      finding.verdict === "unsure" &&
      body.decision === "APPROVED_VIOLATION" &&
      body.evidenceLine === undefined &&
      finding.evidence.length === 0
    ) {
      throw new ProblemError({
        status: 400,
        typeSlug: "evidence-line-required",
        title: "Evidence line number is required for unsure violation",
        detail:
          "Marking an unsure finding as a confirmed violation requires a 1-based evidenceLine (FAQ-09).",
        code: "EVIDENCE_LINE_REQUIRED",
      });
    }

    if (body.evidenceLine !== undefined && finding.sourceCode) {
      const lineCount = finding.sourceCode.split(/\r?\n/).length;
      if (body.evidenceLine > lineCount) {
        throw new ProblemError({
          status: 400,
          typeSlug: "invalid-evidence-line",
          title: "Evidence line out of range",
          detail: `evidenceLine ${body.evidenceLine} exceeds source file line count (${lineCount}).`,
          code: "INVALID_EVIDENCE_LINE",
        });
      }
    }

    const updated = await deps.repo.updateReviewFindingDecision({
      findingId,
      taUserId: principal.userId,
      decision: body.decision,
      evidenceLine: body.evidenceLine,
      decidedAt: now,
    });

    return reply.status(200).send({ finding: updated });
  });
}
