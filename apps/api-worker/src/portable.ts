/**
 * Re-exports exactly the pieces of this Worker that are runtime-independent:
 * routes and middleware that take everything they need from Hono context
 * (`c.get("db")`, `c.get("runtime")`) and never read `c.env` or
 * `c.executionCtx`. `apps/self-hosted` imports from here (never from
 * `./index`) to run the real routes against SQLite, local storage and
 * Encore Pub/Sub. Nothing reachable from this file may use the ambient
 * Cloudflare `Env` type — see context.md's "Self-host Phase A" section.
 */
export type { AppVariables } from "./lib/app-variables";
export { dispatchToBroker } from "./lib/dispatch-to-broker";
export type { ApiRuntime, DispatchResult } from "./lib/runtime";
export { errorHandler, notFoundHandler } from "./middleware/error-handler";
export { structuredLogger } from "./middleware/logger";
export { requestId } from "./middleware/request-id";
export { assetsRoute } from "./routes/v1/assets";
export { presetsRoute } from "./routes/v1/presets";
export { processingJobsRoute } from "./routes/v1/processing-jobs";
export { projectsRoute } from "./routes/v1/projects";
