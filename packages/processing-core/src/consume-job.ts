import type { ProcessingDeps } from "./deps";
import { processJob } from "./process-job";

/** What the consumer must tell its broker: the message is done with, or deliver it again. */
export type MessageDisposition = "ack" | "retry";

/**
 * Runs the job one delivered message refers to and decides the message's
 * fate. Both brokers deliver at least once, so the same job ID can arrive
 * several times; `processJob` claims the job atomically and every delivery
 * but the winning one is acknowledged without doing any work.
 */
export async function consumeProcessingJob(
  deps: ProcessingDeps,
  jobId: string,
): Promise<MessageDisposition> {
  const start = Date.now();
  try {
    const outcome = await processJob(deps, jobId);
    console.log(
      JSON.stringify({
        event: "processing.queue.processed",
        jobId,
        outcome: outcome.outcome,
        durationMs: Date.now() - start,
        timestamp: new Date().toISOString(),
      }),
    );
    return outcome.outcome === "failed" && outcome.retryable ? "retry" : "ack";
  } catch (error) {
    // processJob is designed not to throw (every code path returns an outcome) — an escape
    // here means an unexpected bug or a database failure, not a classified processing failure.
    // Retry rather than silently drop, and never forward the raw error text past this log line.
    console.error(
      JSON.stringify({
        event: "processing.queue.unhandled_error",
        jobId,
        error: error instanceof Error ? error.message : "unknown error",
        timestamp: new Date().toISOString(),
      }),
    );
    return "retry";
  }
}
