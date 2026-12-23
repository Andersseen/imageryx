import {
  consumeProcessingJob,
  isProcessingJobMessage,
  type ProcessingDeps,
} from "@imageryx/processing-core";
import { createLimiter } from "./limiter";

export interface MessageHandlerOptions {
  concurrency: number;
  /** Called once a delivery is finished with, whatever became of the job. */
  onHandled?: (jobId: string) => void;
}

/** Asks for redelivery: throwing is how an Encore handler refuses a message. */
export class RedeliveryRequestedError extends Error {}

/** Translates the shared consumer's ack/retry decision into Encore's resolve/throw. */
export function createProcessingMessageHandler(
  deps: ProcessingDeps,
  { concurrency, onHandled }: MessageHandlerOptions,
): (message: unknown) => Promise<void> {
  const limit = createLimiter(concurrency);

  return async (message) => {
    if (!isProcessingJobMessage(message)) {
      // Resolving drops it: it can never succeed, and there is no dead-letter queue.
      console.error(JSON.stringify({ event: "processing.message.invalid" }));
      return;
    }
    const { jobId } = message;
    const disposition = await limit(() => consumeProcessingJob(deps, jobId));
    onHandled?.(jobId);
    if (disposition === "retry") {
      throw new RedeliveryRequestedError(
        `processing job ${jobId} asked to be retried`,
      );
    }
  };
}
