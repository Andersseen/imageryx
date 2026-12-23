import type { ProcessingJobDispatcher } from "@imageryx/processing-core";
import type { DispatchResult } from "./runtime";

/**
 * Hands a persisted job to a broker and reports, rather than throws, a
 * publish failure: the job row is already `queued`, so the request that
 * created it has succeeded either way.
 */
export async function dispatchToBroker(
  dispatcher: ProcessingJobDispatcher,
  jobId: string,
): Promise<DispatchResult> {
  try {
    await dispatcher.dispatch(jobId);
    return { mode: "queue", dispatched: true };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "processing.queue_publish_failed",
        jobId,
        error: error instanceof Error ? error.message : "unknown error",
      }),
    );
    return { mode: "queue", dispatched: false };
  }
}
