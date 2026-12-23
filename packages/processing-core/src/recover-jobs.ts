import {
  AssetRepository,
  ProcessingJobRepository,
  VariantRepository,
  type DatabaseClient,
} from "@imageryx/database";
import type { ProcessingJobDispatcher } from "./dispatcher";

export const INTERRUPTED_ERROR_CODE = "processing_interrupted";
const INTERRUPTED_ERROR_MESSAGE =
  "Processing was interrupted before it finished.";

export interface RecoverJobsDeps {
  db: DatabaseClient;
  dispatcher: ProcessingJobDispatcher;
  maxAttempts: number;
}

export interface RecoverJobsOptions {
  /** A job still `processing` that started before this has lost its worker. */
  processingStartedBefore: Date;
  /** Lets a runtime skip queued jobs it knows the broker still holds. Defaults to dispatching every queued job. */
  shouldDispatch?: (jobId: string) => boolean;
}

export interface RecoverJobsResult {
  /** Interrupted jobs put back to `queued`. */
  requeued: number;
  /** Interrupted jobs that had used up their attempts. */
  failed: number;
  /** Queued jobs handed to the broker again. */
  dispatched: number;
}

/**
 * Brings the broker back in line with the database, which is the source of
 * truth for what work exists. Covers the two ways a job can be stranded:
 *
 * - `processing` with no worker, because the process died mid-job. A later
 *   delivery alone cannot fix this: `processJob` skips a job that is already
 *   `processing`. It counts as a used attempt, so an image that reliably
 *   kills the process ends up `failed` instead of crash-looping forever.
 * - `queued` with no message, because publishing failed or the broker lost
 *   its data.
 *
 * Dispatching a job the broker also still holds only causes a duplicate
 * delivery, which the atomic claim in `processJob` makes harmless.
 */
export async function recoverJobs(
  deps: RecoverJobsDeps,
  options: RecoverJobsOptions,
): Promise<RecoverJobsResult> {
  const jobs = new ProcessingJobRepository(deps.db);
  const result: RecoverJobsResult = { requeued: 0, failed: 0, dispatched: 0 };

  const interrupted = await jobs.listProcessingStartedBefore(
    options.processingStartedBefore.toISOString(),
  );
  for (const job of interrupted) {
    const nextStatus = job.attempts < deps.maxAttempts ? "queued" : "failed";
    const released = await jobs.releaseInterrupted(job, {
      nextStatus,
      errorCode: INTERRUPTED_ERROR_CODE,
      errorMessage: INTERRUPTED_ERROR_MESSAGE,
    });
    if (!released) continue;
    if (nextStatus === "queued") {
      result.requeued += 1;
      continue;
    }

    result.failed += 1;
    if (job.input.type === "inspect-metadata") {
      await new AssetRepository(deps.db).update(job.input.assetId, {
        processingStatus: "failed",
      });
    } else if (job.input.type === "generate-variant") {
      const variants = new VariantRepository(deps.db);
      const variant = await variants.findByAssetAndPresetHash(
        job.input.assetId,
        job.input.presetHash,
      );
      if (variant) await variants.update(variant.id, { status: "failed" });
    }
  }

  for (const job of await jobs.listQueued()) {
    if (options.shouldDispatch && !options.shouldDispatch(job.id)) continue;
    // Not caught: if the broker is unreachable the rest would fail too. Every job left
    // behind is still `queued`, so the caller's next sweep picks it up.
    await deps.dispatcher.dispatch(job.id);
    result.dispatched += 1;
  }

  return result;
}
