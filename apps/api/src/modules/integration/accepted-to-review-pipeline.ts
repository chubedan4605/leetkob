import type { JudgeResultPayload } from "@leetkob/contracts";
import type { JudgeQueueTransport } from "../queue/judge-queue.js";
import type {
  ReviewQueueFindingRecord,
  SubmissionsRepository,
} from "../submissions/submissions.repository.js";
import { VerdictResultConsumer } from "../submissions/verdict-consumer.js";
import type { ConstraintCheckerClient } from "./checker-client.js";

/**
 * PA#3 T17 Integration Pipeline:
 * Worker (`Accepted` on `JUDGE_RESULTS`) -> Constraint Checker (hard rules -> LLM) -> TA Review Queue.
 *
 * SYLLABUS RULE (40pt zero-out guard):
 * - Findings NEVER mutate student grades directly and NEVER auto-publish before TA review.
 * - Non-Accepted submissions (`WA`, `TLE`, `MLE`, `RE`, `CE`) NEVER invoke the checker (FAQ-04).
 */
export function createAcceptedToReviewConsumer(deps: {
  transport: JudgeQueueTransport;
  repo: SubmissionsRepository;
  checker: ConstraintCheckerClient;
}): VerdictResultConsumer {
  return new VerdictResultConsumer(
    deps.transport,
    deps.repo,
    async (result: JudgeResultPayload) => {
      // Strictly gate on Accepted submissions (FAQ-04)
      if (result.overallVerdict !== "AC") {
        return;
      }

      const submission = await deps.repo.findSubmissionById(result.submissionId);
      if (!submission) return;

      const lab = await deps.repo.findLabById(result.labId);
      if (!lab || !lab.constraints || lab.constraints.length === 0) {
        return;
      }

      const checked = await deps.checker.checkAcceptedSubmission({
        statementMd: lab.statementMd ?? lab.title,
        constraints: lab.constraints,
        sourceCode: submission.sourceCode,
      });

      // Every violation & unsure enters TA Review Queue as PENDING (never auto-deducted!)
      const findingsToStore: Array<Omit<ReviewQueueFindingRecord, "id" | "createdAt">> =
        checked.results.map((item) => ({
          ...item,
          labId: lab.id,
          submissionId: submission.id,
          studentId: submission.studentId,
          model: checked.model,
          promptVersion: checked.promptVersion,
          isSampledPass: false,
          taDecision: item.verdict === "pass" ? "APPROVED_PASS" : "PENDING",
        }));

      await deps.repo.saveReviewQueueFindings(findingsToStore);
    },
  );
}
