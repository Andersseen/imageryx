import type { DatabaseClient } from "@imageryx/database";
import {
  recoverJobs,
  type ProcessingJobDispatcher,
  type RecoverJobsOptions,
} from "@imageryx/processing-core";

/** How long a job may stay `processing`, or a published job stay `queued`, before it is presumed lost. */
const STALE_AFTER_MS = 15 * 60_000;

/** Sorts after every timestamp the database holds: at startup nothing can genuinely be running. */
const END_OF_TIME = new Date("9999-12-31T23:59:59.999Z");

export interface JobRecoveryOptions {
  db: DatabaseClient;
  dispatcher: ProcessingJobDispatcher;
  maxAttempts: number;
  now?: () => number;
}

/**
 * Keeps Encore Pub/Sub in line with SQLite, which is the source of truth
 * for what work exists. Assumes one process per database, like
 * `SqliteDatabaseClient` itself.
 *
 * Publishing goes through `dispatcher` so that this knows what the broker
 * already holds, and a sweep does not republish the whole backlog each time.
 */
export class JobRecovery {
  private readonly publishedAt = new Map<string, number>();
  private readonly now: () => number;
  private sweeping = false;

  constructor(private readonly options: JobRecoveryOptions) {
    this.now = options.now ?? Date.now;
  }

  readonly dispatcher: ProcessingJobDispatcher = {
    dispatch: async (jobId) => {
      // Recorded first: the message can be delivered and forgotten before `dispatch` returns.
      this.publishedAt.set(jobId, this.now());
      try {
        await this.options.dispatcher.dispatch(jobId);
      } catch (error) {
        this.publishedAt.delete(jobId);
        throw error;
      }
    },
  };

  /** The broker no longer holds this job's message, or is about to redeliver it by itself. */
  forget(jobId: string): void {
    this.publishedAt.delete(jobId);
  }

  /** Call before subscribing: every job still `processing` belonged to the previous process. */
  async recoverOnStartup(): Promise<void> {
    await this.recover({ processingStartedBefore: END_OF_TIME });
  }

  async sweep(): Promise<void> {
    const staleBefore = this.now() - STALE_AFTER_MS;
    await this.recover({
      processingStartedBefore: new Date(staleBefore),
      shouldDispatch: (jobId) =>
        (this.publishedAt.get(jobId) ?? -Infinity) < staleBefore,
    });
  }

  /** Never rejects: an unreachable broker must not stop the API, and the next sweep tries again. */
  private async recover(options: RecoverJobsOptions): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const result = await recoverJobs(
        {
          db: this.options.db,
          dispatcher: this.dispatcher,
          maxAttempts: this.options.maxAttempts,
        },
        options,
      );
      if (result.requeued + result.failed + result.dispatched > 0) {
        console.log(
          JSON.stringify({ event: "processing.recovery", ...result }),
        );
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "processing.recovery_failed",
          error: error instanceof Error ? error.message : "unknown error",
        }),
      );
    } finally {
      this.sweeping = false;
    }
  }
}
