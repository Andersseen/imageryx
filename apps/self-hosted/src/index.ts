// First on purpose: the Encore SDK reads its environment while it is being imported.
import "./bootstrap-env";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { listenAddr, run } from "@encore.dev/sdk";
import { waitUntil } from "@encore.dev/sdk/shutdown";
import {
  createSqliteDatabaseClient,
  getSelfHostedMigrationStatus,
} from "@imageryx/database/node";
import {
  createTransformationProvider,
  LocalStorageProvider,
} from "@imageryx/providers/node";
import { createSelfHostedApp } from "./app";
import { parseSelfHostedConfig } from "./config";
import {
  encoreJobDispatcher,
  setProcessingJobHandler,
} from "./encore/processing-jobs";
import { JobRecovery } from "./processing/job-recovery";
import { createProcessingMessageHandler } from "./processing/message-handler";
import { createSelfHostedRuntime } from "./runtime";

const RECOVERY_SWEEP_INTERVAL_MS = 60_000;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

async function main(): Promise<void> {
  const config = parseSelfHostedConfig(process.env, repoRoot);

  // Fails loudly if migrations are missing rather than booting against a schema-less database —
  // run `pnpm db:migrate:self-hosted` first (see README.md's self-host quickstart).
  const status = await getSelfHostedMigrationStatus(config.databasePath);
  const pending = status.filter((entry) => !entry.applied);
  if (pending.length > 0) {
    throw new Error(
      `database at ${config.databasePath} has ${pending.length} pending migration(s). Run \`pnpm db:migrate:self-hosted\` first.`,
    );
  }

  const db = createSqliteDatabaseClient(config.databasePath);
  const storage = new LocalStorageProvider({
    rootDirectory: config.storagePath,
  });
  const recovery = new JobRecovery({
    db,
    dispatcher: encoreJobDispatcher,
    maxAttempts: config.processingMaxAttempts,
  });

  setProcessingJobHandler(
    createProcessingMessageHandler(
      {
        db,
        storage,
        maxAttempts: config.processingMaxAttempts,
        createTransformationProvider,
      },
      {
        concurrency: config.processingConcurrency,
        onHandled: (jobId) => recovery.forget(jobId),
      },
    ),
  );

  const app = createSelfHostedApp({
    db,
    appEnv: config.appEnv,
    runtime: createSelfHostedRuntime({
      storage,
      dispatcher: recovery.dispatcher,
      maxUploadSizeBytes: config.maxUploadSizeBytes,
      deliveryUrl: config.deliveryUrl,
      waitUntil,
    }),
  });

  await recovery.recoverOnStartup();
  const sweep = setInterval(
    () => void recovery.sweep(),
    RECOVERY_SWEEP_INTERVAL_MS,
  );

  console.log(
    `Imageryx self-hosted runtime starting on http://${listenAddr()} (database: ${config.databasePath}, storage: ${config.storagePath})`,
  );
  try {
    // Serves the app, starts the subscription, and resolves once a SIGTERM/SIGINT has drained both.
    await run(app);
  } finally {
    clearInterval(sweep);
    db.close();
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(
      "Self-hosted runtime failed:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  },
);
