import type { TransformationProviderName } from "@imageryx/contracts";
import { dispatchProcessingJob } from "./dispatch-processing";
import { getMaxUploadSizeBytes, getStorageProvider } from "./env";
import type { ApiRuntime } from "./runtime";

/** `getExecutionContext` is called lazily: Hono's `c.executionCtx` throws when a request was made without one. */
export function createCloudflareRuntime(
  env: Env,
  getExecutionContext: () => {
    waitUntil(promise: Promise<unknown>): void;
  },
): ApiRuntime {
  const waitUntil = (promise: Promise<unknown>) =>
    getExecutionContext().waitUntil(promise);
  return {
    get storage() {
      return getStorageProvider(env);
    },
    maxUploadSizeBytes: getMaxUploadSizeBytes(env),
    deliveryUrl: env.DELIVERY_URL,
    downloadSigningSecret: env.DOWNLOAD_SIGNING_SECRET,
    transformationProvider:
      env.TRANSFORMATION_PROVIDER as TransformationProviderName,
    dispatchProcessingJob: (jobId) =>
      dispatchProcessingJob(env, waitUntil, jobId),
    waitUntil,
  };
}
