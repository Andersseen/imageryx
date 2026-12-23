/**
 * @imageryx/processing-core
 *
 * What happens when a processing job runs, independent of what delivered
 * it. Imports no Cloudflare binding, no Encore SDK, no Hono and no Node
 * built-in: the Queue consumer (`apps/processing-worker`) and the Encore
 * Pub/Sub consumer (`apps/self-hosted`) both call into this package and
 * inject their own adapters through `ProcessingDeps`.
 */
export * from "./consume-job";
export * from "./deps";
export * from "./dispatcher";
export * from "./errors";
export * from "./process-job";
export * from "./recover-jobs";
