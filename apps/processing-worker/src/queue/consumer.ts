import {
  consumeProcessingJob,
  isProcessingJobMessage,
} from "@imageryx/processing-core";
import { buildProcessingDeps } from "../lib/env";

/**
 * Cloudflare Queues adapter: everything about running a job lives in
 * `@imageryx/processing-core`, this only translates a batch into job IDs and
 * the resulting disposition into `ack()`/`retry()`.
 */
export async function handleQueueBatch(
  batch: MessageBatch<unknown>,
  env: Env,
  _ctx: ExecutionContext,
): Promise<void> {
  const deps = buildProcessingDeps(env);

  for (const message of batch.messages) {
    if (!isProcessingJobMessage(message.body)) {
      console.error(
        JSON.stringify({
          event: "processing.queue.invalid_message",
          messageId: message.id,
          timestamp: new Date().toISOString(),
        }),
      );
      message.retry();
      continue;
    }

    const disposition = await consumeProcessingJob(deps, message.body.jobId);
    if (disposition === "retry") message.retry();
    else message.ack();
  }
}
