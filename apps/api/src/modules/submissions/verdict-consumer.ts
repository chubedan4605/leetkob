import type { JudgeResultPayload } from "@leetkob/contracts";
import { withSpan } from "@leetkob/telemetry";
import { apiLogger } from "../../common/logger.js";
import { parseJudgeResultMessage, type JudgeQueueTransport } from "../queue/judge-queue.js";
import type { SubmissionsRepository } from "./submissions.repository.js";

export interface ConsumedVerdictEvent {
  result: JudgeResultPayload;
  inserted: boolean;
}

/**
 * Consumes JudgeResultPayload messages from the results queue and persists them
 * idempotently (exactly 1 verdict set per submission — PA#3 T06).
 */
export class VerdictResultConsumer {
  constructor(
    private readonly transport: JudgeQueueTransport,
    private readonly repo: SubmissionsRepository,
    private readonly onAccepted?: (result: JudgeResultPayload) => Promise<void>,
  ) {}

  async consumeOne(): Promise<ConsumedVerdictEvent | null> {
    const raw = await this.transport.popResult();
    if (!raw) return null;

    const result = parseJudgeResultMessage(raw);
    const ids = { submissionId: result.submissionId, labId: result.labId };
    // Continues the judge's trace: verdict.store is a child of judge.job via the result's traceparent.
    return withSpan(
      "verdict.store",
      {
        parentTraceparent: result.traceparent ?? null,
        attributes: { ...ids, "leetkob.verdict": result.overallVerdict },
      },
      async () => {
        const { inserted } = await this.repo.saveJudgeResultOnce(result);
        apiLogger.info(
          { ...ids, verdict: result.overallVerdict, inserted },
          inserted ? "judge verdict stored" : "duplicate judge verdict ignored",
        );

        if (inserted && result.overallVerdict === "AC" && this.onAccepted) {
          await this.onAccepted(result);
        }

        return { result, inserted };
      },
    );
  }

  async drainAll(): Promise<ConsumedVerdictEvent[]> {
    const events: ConsumedVerdictEvent[] = [];
    while (true) {
      const ev = await this.consumeOne();
      if (!ev) break;
      events.push(ev);
    }
    return events;
  }
}
