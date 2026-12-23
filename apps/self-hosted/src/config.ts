import { resolve } from "node:path";
import { z } from "zod";

/** Kept apart from the API, so that a project whose slug is `v1` or `health` still resolves. */
export const DELIVERY_BASE_PATH = "/delivery";

/**
 * Validates only the configuration this runtime component actually owns —
 * mirrors `packages/providers/src/config/provider-config.schema.ts`'s
 * `parseStorageConfig` split (validate only the half of the environment a
 * given caller reads, so an unrelated missing var can never take this
 * runtime down). The self-hosted Node process needs none of
 * `CLOUDFLARE_ACCOUNT_ID`/R2/Queues/Cloudinary/DevAuth to boot.
 */
const rawSelfHostedEnvSchema = z.object({
  RUNTIME: z.literal("node").default("node"),
  DATABASE_PROVIDER: z.literal("sqlite").default("sqlite"),
  DATABASE_PATH: z.string().min(1).default(".local/self-hosted/imageryx.db"),
  APP_ENV: z.enum(["development", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(8790),
  LOCAL_STORAGE_PATH: z.string().min(1).default(".local/self-hosted/storage"),
  /** Public base URL of the delivery routes, which this process serves under `/delivery`. */
  DELIVERY_URL: z.url().optional().or(z.literal("")),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().positive().default(25),
  /** At most 3, because Encore's NSQ transport never delivers a message more often than that. */
  PROCESSING_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(3),
  PROCESSING_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
});

export class InvalidSelfHostedConfigError extends Error {}

export interface SelfHostedConfig {
  runtime: "node";
  databaseProvider: "sqlite";
  /** Always absolute — repo-root-relative paths (the local-dev default) are resolved against `repoRoot`. */
  databasePath: string;
  appEnv: "development" | "production";
  port: number;
  /** Always absolute, like `databasePath`. */
  storagePath: string;
  deliveryUrl: string;
  maxUploadSizeBytes: number;
  processingMaxAttempts: number;
  processingConcurrency: number;
}

export function parseSelfHostedConfig(
  env: Readonly<Record<string, string | undefined>>,
  repoRoot: string,
): SelfHostedConfig {
  const parsed = rawSelfHostedEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new InvalidSelfHostedConfigError(
      `invalid self-hosted runtime configuration: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`,
    );
  }
  const data = parsed.data;

  return {
    runtime: data.RUNTIME,
    databaseProvider: data.DATABASE_PROVIDER,
    databasePath: resolve(repoRoot, data.DATABASE_PATH),
    appEnv: data.APP_ENV,
    port: data.PORT,
    storagePath: resolve(repoRoot, data.LOCAL_STORAGE_PATH),
    deliveryUrl:
      data.DELIVERY_URL || `http://localhost:${data.PORT}${DELIVERY_BASE_PATH}`,
    maxUploadSizeBytes: Math.floor(data.MAX_UPLOAD_SIZE_MB * 1024 * 1024),
    processingMaxAttempts: data.PROCESSING_MAX_ATTEMPTS,
    processingConcurrency: data.PROCESSING_CONCURRENCY,
  };
}
