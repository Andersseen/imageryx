import {
  ProcessingJobRepository,
  type DatabaseClient,
} from "@imageryx/database";
import {
  createSqliteTestDatabase,
  insertTestProject,
} from "@imageryx/database/testing";
import type { ProcessingDeps } from "@imageryx/processing-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvalidSelfHostedConfigError,
  parseSelfHostedConfig,
} from "../src/config";
import { JobRecovery } from "../src/processing/job-recovery";
import { createLimiter } from "../src/processing/limiter";
import {
  createProcessingMessageHandler,
  RedeliveryRequestedError,
} from "../src/processing/message-handler";
import { InProcessBroker } from "./support/in-process-broker";

describe("createLimiter", () => {
  it("never runs more than the limit, runs everything, and survives failures", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let peak = 0;
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        limit(async () => {
          peak = Math.max(peak, ++running);
          await new Promise((resolve) => setTimeout(resolve, 2));
          running -= 1;
          if (index % 3 === 0) throw new Error("task failed");
          return index;
        }),
      ),
    );
    expect(peak).toBe(2);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    expect(await limit(async () => "still works")).toBe("still works");
  });
});

describe("parseSelfHostedConfig", () => {
  it("defaults to repo-local paths and its own delivery routes", () => {
    expect(parseSelfHostedConfig({ PORT: "9000" }, "/repo")).toMatchObject({
      databasePath: "/repo/.local/self-hosted/imageryx.db",
      storagePath: "/repo/.local/self-hosted/storage",
      deliveryUrl: "http://localhost:9000/delivery",
      maxUploadSizeBytes: 25 * 1024 * 1024,
      processingMaxAttempts: 3,
      processingConcurrency: 2,
    });
  });

  it("keeps absolute paths", () => {
    const config = parseSelfHostedConfig(
      { DATABASE_PATH: "/data/a.db", LOCAL_STORAGE_PATH: "/data/files" },
      "/repo",
    );
    expect(config.databasePath).toBe("/data/a.db");
    expect(config.storagePath).toBe("/data/files");
  });

  it("refuses more attempts than the broker will ever deliver, naming the variable", () => {
    const parse = () =>
      parseSelfHostedConfig({ PROCESSING_MAX_ATTEMPTS: "4" }, "/repo");
    expect(parse).toThrow(InvalidSelfHostedConfigError);
    expect(parse).toThrow(/PROCESSING_MAX_ATTEMPTS/);
  });
});

describe("with a database", () => {
  let db: DatabaseClient;
  let teardown: () => Promise<void>;
  let jobs: ProcessingJobRepository;
  let projectId: string;

  beforeEach(async () => {
    ({ db, teardown } = await createSqliteTestDatabase());
    jobs = new ProcessingJobRepository(db);
    projectId = (await insertTestProject(db)).id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await teardown();
  });

  const createJob = () =>
    jobs.create({
      projectId,
      type: "inspect-metadata",
      input: { type: "inspect-metadata", assetId: crypto.randomUUID() },
    });

  describe("createProcessingMessageHandler", () => {
    const handlerFor = (onHandled = vi.fn()) => ({
      onHandled,
      handle: createProcessingMessageHandler(
        { db, maxAttempts: 3 } as ProcessingDeps,
        { concurrency: 1, onHandled },
      ),
    });

    it("resolves for a job that failed for good", async () => {
      const { handle, onHandled } = handlerFor();
      const job = await createJob();
      await handle({ jobId: job.id });
      expect((await jobs.findById(job.id))?.errorCode).toBe("missing_resource");
      expect(onHandled).toHaveBeenCalledWith(job.id);
    });

    it("throws for a transient failure, so that Encore redelivers", async () => {
      const { handle, onHandled } = handlerFor();
      vi.spyOn(db, "queryOne").mockRejectedValue(new Error("disk I/O"));
      await expect(handle({ jobId: "x" })).rejects.toThrow(
        RedeliveryRequestedError,
      );
      expect(onHandled).toHaveBeenCalledWith("x");
    });

    it("drops a message that can never be valid", async () => {
      await expect(handlerFor().handle({ job: 1 })).resolves.toBeUndefined();
    });
  });

  describe("JobRecovery", () => {
    const MINUTE = 60_000;
    let broker: InProcessBroker;
    let now: number;
    let recovery: JobRecovery;

    beforeEach(() => {
      broker = new InProcessBroker();
      now = Date.now();
      recovery = new JobRecovery({
        db,
        dispatcher: broker,
        maxAttempts: 3,
        now: () => now,
      });
    });

    it("requeues whatever the previous process was running", async () => {
      const job = await createJob();
      await jobs.claim(job.id, new Date(now).toISOString());
      await recovery.recoverOnStartup();
      expect((await jobs.findById(job.id))?.status).toBe("queued");
      expect(broker.published).toEqual([job.id]);
    });

    it("does not touch a running job until it is stale", async () => {
      const job = await createJob();
      await jobs.claim(job.id, new Date(now).toISOString());
      now += 14 * MINUTE;
      await recovery.sweep();
      expect(broker.published).toEqual([]);
      now += 2 * MINUTE;
      await recovery.sweep();
      expect(broker.published).toEqual([job.id]);
    });

    it("republishes a queued job only once its message is presumed lost", async () => {
      const job = await createJob();
      await recovery.dispatcher.dispatch(job.id);
      await recovery.sweep();
      expect(broker.published).toHaveLength(1);
      now += 16 * MINUTE;
      await recovery.sweep();
      expect(broker.published).toHaveLength(2);
    });

    it("publishes on the next sweep what a down broker did not accept", async () => {
      const job = await createJob();
      broker.available = false;
      await expect(recovery.dispatcher.dispatch(job.id)).rejects.toThrow();
      await expect(recovery.sweep()).resolves.toBeUndefined();
      broker.available = true;
      await recovery.sweep();
      expect(broker.published).toEqual([job.id]);
    });

    it("treats a requeued job as unpublished once its message was handled", async () => {
      const job = await createJob();
      await recovery.dispatcher.dispatch(job.id);
      recovery.forget(job.id);
      await recovery.sweep();
      expect(broker.published).toHaveLength(2);
    });
  });
});
