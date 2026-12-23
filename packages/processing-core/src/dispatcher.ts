/**
 * The message every runtime puts on its broker: only a job ID, never image
 * bytes or a secret, so the consumer always re-reads the authoritative job
 * row before doing any work.
 */
export interface ProcessingJobMessage {
  jobId: string;
}

export function isProcessingJobMessage(
  value: unknown,
): value is ProcessingJobMessage {
  if (typeof value !== "object" || value === null) return false;
  const { jobId } = value as Record<string, unknown>;
  return typeof jobId === "string" && jobId.length > 0;
}

/**
 * Hands an already-persisted job to a broker. Resolves once the broker has
 * accepted the message and rejects otherwise; the job row stays `queued`
 * either way, so a rejected dispatch is recoverable.
 */
export interface ProcessingJobDispatcher {
  dispatch(jobId: string): Promise<void>;
}
