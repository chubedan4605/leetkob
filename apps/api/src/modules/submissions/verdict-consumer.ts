import type { JudgeResultPayload } from "@leetkob/contracts";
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
    private readonly options?: { invokeOnAllVerdicts?: boolean },
  ) {}

  async consumeOne(): Promise<ConsumedVerdictEvent | null> {
    const raw = await this.transport.popResult();
    if (!raw) return null;

    const result = parseJudgeResultMessage(raw);
    const { inserted } = await this.repo.saveJudgeResultOnce(result);

    if (
      inserted &&
      this.onAccepted &&
      (this.options?.invokeOnAllVerdicts || result.overallVerdict === "AC")
    ) {
      await this.onAccepted(result);
    }

    return { result, inserted };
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
