import {
  type ProcessingJobDispatcher,
  type ProcessingJobMessage,
} from "@imageryx/processing-core";
import { Subscription, Topic } from "@encore.dev/sdk/pubsub";

/**
 * The only place Encore Pub/Sub appears. Everything else sees a
 * `ProcessingJobDispatcher` to publish with, and a handler to be called by.
 *
 * Encore reads these declarations statically, so they have to stay at module
 * level with literal options — hence the settable handler, rather than a
 * factory taking dependencies.
 */
type MessageHandler = (message: unknown) => Promise<void>;

let currentHandler: MessageHandler | null = null;

export function setProcessingJobHandler(handler: MessageHandler): void {
  currentHandler = handler;
}

const processingJobsTopic = new Topic<ProcessingJobMessage>("processing-jobs", {
  deliveryGuarantee: "at-least-once",
});

export const processJobSubscription = new Subscription(
  processingJobsTopic,
  "process-job",
  {
    handler: async (message) => {
      if (!currentHandler) throw new Error("no processing job handler is set");
      await currentHandler(message.data);
    },
    // Honored by `encore run` and Encore-managed clouds. The self-hosted NSQ transport
    // (SDK 2.0.6) ignores it: always 3 deliveries, 90s × attempt apart, then the message is
    // dropped. `maxAttempts` states the same limit so the two agree.
    retryPolicy: { minBackoff: "10s", maxBackoff: "10m", maxAttempts: 3 },
  },
);

/** `publish` rejects when the broker did not accept the message, as the contract requires. */
export const encoreJobDispatcher: ProcessingJobDispatcher = {
  dispatch: async (jobId) => {
    await processingJobsTopic.publish({ jobId });
  },
};
