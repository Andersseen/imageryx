import type { ProcessingJobDispatcher } from "@imageryx/processing-core";

/**
 * Stands in for Encore Pub/Sub where a test is about everything around it.
 * Delivers each published job to the real message handler, once. What Encore
 * itself does is covered against a real broker in `test-e2e/`.
 */
export class InProcessBroker implements ProcessingJobDispatcher {
  readonly published: string[] = [];
  available = true;
  handler: ((message: unknown) => Promise<void>) | null = null;
  private readonly deliveries: Promise<void>[] = [];

  async dispatch(jobId: string): Promise<void> {
    if (!this.available) throw new Error("broker unavailable");
    this.published.push(jobId);
    if (this.handler) {
      this.deliveries.push(this.handler({ jobId }).catch(() => undefined));
    }
  }

  async drained(): Promise<void> {
    while (this.deliveries.length > 0) await this.deliveries.shift();
  }
}
