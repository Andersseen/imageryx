import type { TransformationProviderName } from "@imageryx/contracts";
import type { TransformationProviderCapabilities } from "@imageryx/image-core";
import type { StorageProvider } from "@imageryx/providers";

/** `inline-local` is api-worker's own no-broker fallback; every real broker reports `queue`. */
export type DispatchMode = "queue" | "inline-local";

export interface DispatchResult {
  mode: DispatchMode;
  /** `false` only for `mode: "queue"` — publishing failed, but the job row was already persisted as `queued` and remains recoverable. */
  dispatched: boolean;
}

/**
 * What the `/v1` routes need from the process they run in, other than the
 * database. Routes read it from Hono context (`c.get("runtime")`) and never
 * touch `c.env`, which is what lets `apps/self-hosted` mount the same routes
 * (see `../portable.ts`). `cloudflare-runtime.ts` is the Workers
 * implementation.
 */
export interface ApiRuntime {
  /** A getter in practice: resolved per use, so a route that never stores anything is unaffected by a storage misconfiguration. */
  readonly storage: StorageProvider;
  readonly maxUploadSizeBytes: number;
  /** Public base URL of whatever serves originals and variants. */
  readonly deliveryUrl: string;
  /** `null` when this runtime has no signed-download endpoint. */
  readonly downloadSigningSecret: string | null;
  readonly transformationProvider: TransformationProviderName;
  /** The transformation providers this runtime can actually run; omitted means the Workers set. */
  readonly transformationCapabilities?: readonly TransformationProviderCapabilities[];
  dispatchProcessingJob(jobId: string): Promise<DispatchResult>;
  /** Lets work outlive the response without delaying it. */
  waitUntil(promise: Promise<unknown>): void;
}
