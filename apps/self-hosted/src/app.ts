import type { HealthCheckResponse } from "@imageryx/contracts";
import {
  assetsRoute,
  errorHandler,
  notFoundHandler,
  presetsRoute,
  processingJobsRoute,
  projectsRoute,
  requestId,
  structuredLogger,
  type ApiRuntime,
  type AppVariables,
} from "@imageryx/api-worker/portable";
import type { DatabaseClient } from "@imageryx/database";
import { createDeliveryRoute } from "@imageryx/delivery-worker/portable";
import { Hono } from "hono";
import { DELIVERY_BASE_PATH } from "./config";
import { VERSION } from "./version";

export interface ReadinessResponse {
  runtime: "node";
  database: "sqlite";
  status: "ready" | "unavailable";
}

export interface CreateSelfHostedAppOptions {
  db: DatabaseClient;
  runtime: ApiRuntime;
  appEnv: "development" | "production";
}

/**
 * The self-hosted application. Every route and middleware is the real,
 * unmodified one the Cloudflare Workers use, imported from their
 * `./portable` subpaths; only what is injected differs — SQLite instead of
 * D1 (`db`), and local storage, Sharp and Encore Pub/Sub (`runtime`) instead
 * of R2, Cloudflare Images and Queues.
 *
 * Knows nothing about Encore, so tests can drive it without a broker. Not
 * mounted yet: `/v1/tags`, `/v1/stats`, `/v1/api-keys`, signed downloads,
 * and any authentication (see context.md).
 */
export function createSelfHostedApp({
  db,
  runtime,
  appEnv,
}: CreateSelfHostedAppOptions) {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use("*", requestId);
  app.use("*", structuredLogger);
  app.use("*", async (c, next) => {
    c.set("db", db);
    c.set("runtime", runtime);
    await next();
  });

  app.onError(errorHandler);
  app.notFound(notFoundHandler);

  app.get("/health", (c) => {
    const body: HealthCheckResponse = {
      service: "self-hosted",
      status: "healthy",
      environment: appEnv,
      version: VERSION,
      timestamp: new Date().toISOString(),
    };
    return c.json(body);
  });

  // Cloudflare's equivalent readiness check lives at api-worker's own `/health/ready` (see
  // apps/api-worker/src/routes/health.ts) — same shape, `runtime`/`database` swapped, so a
  // client can tell which backend it's talking to without inspecting anything else.
  app.get("/health/ready", async (c) => {
    try {
      await c.get("db").query("SELECT 1");
      const body: ReadinessResponse = {
        runtime: "node",
        database: "sqlite",
        status: "ready",
      };
      return c.json(body);
    } catch {
      const body: ReadinessResponse = {
        runtime: "node",
        database: "sqlite",
        status: "unavailable",
      };
      return c.json(body, 503);
    }
  });

  app.route("/v1/projects", projectsRoute);
  app.route("/v1/presets", presetsRoute);
  app.route("/v1/assets", assetsRoute);
  app.route("/v1/processing-jobs", processingJobsRoute);
  app.route(
    DELIVERY_BASE_PATH,
    createDeliveryRoute<{ Variables: AppVariables }>(() => ({
      db,
      storage: runtime.storage,
    })),
  );

  return app;
}
