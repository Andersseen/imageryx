import {
  dispatchToBroker,
  type ApiRuntime,
} from "@imageryx/api-worker/portable";
import type { ProcessingJobDispatcher } from "@imageryx/processing-core";
import {
  BUILTIN_CAPABILITIES,
  type StorageProvider,
} from "@imageryx/providers";
import { SHARP_CAPABILITIES } from "@imageryx/providers/node";

export interface SelfHostedRuntimeOptions {
  storage: StorageProvider;
  dispatcher: ProcessingJobDispatcher;
  maxUploadSizeBytes: number;
  deliveryUrl: string;
  waitUntil: (promise: Promise<unknown>) => void;
}

/** The self-hosted counterpart of api-worker's `createCloudflareRuntime`. */
export function createSelfHostedRuntime({
  dispatcher,
  ...options
}: SelfHostedRuntimeOptions): ApiRuntime {
  return {
    ...options,
    // Signed downloads are served by delivery-worker's own route, not mounted here yet.
    downloadSigningSecret: null,
    transformationProvider: "sharp",
    // Only what really runs in this process. In particular no `mock`, so a preset Sharp cannot
    // handle is refused instead of producing a simulated image.
    transformationCapabilities: [SHARP_CAPABILITIES, BUILTIN_CAPABILITIES],
    dispatchProcessingJob: (jobId) => dispatchToBroker(dispatcher, jobId),
  };
}
