import { AssetRepository } from "@imageryx/database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  INTERRUPTED_ERROR_CODE,
  isProcessingJobMessage,
  processJob,
  recoverJobs,
} from "../src";
import { createPng, createTestContext, queueVariant } from "./support";
import type { TestContext } from "./support";

const LATER = new Date("9999-12-31T23:59:59.999Z");

describe("recoverJobs", () => {
  let context: TestContext;
  let dispatched: string[];
  const dispatcher = {
    dispatch: async (jobId: string) => {
      dispatched.push(jobId);
    },
  };

  beforeEach(async () => {
    context = await createTestContext();
    dispatched = [];
  });
  afterEach(() => context.teardown());

  const recover = (
    options: Partial<Parameters<typeof recoverJobs>[1]> = {},
    deps: Partial<Parameters<typeof recoverJobs>[0]> = {},
  ) =>
    recoverJobs(
      { db: context.deps.db, dispatcher, maxAttempts: 3, ...deps },
      { processingStartedBefore: LATER, ...options },
    );

  it("requeues an interrupted job, which then completes as a second attempt", async () => {
    const { deps, jobs } = context;
    const { job } = await queueVariant(context, {
      original: await createPng(),
    });
    await jobs.claim(job.id, new Date().toISOString());

    expect(await recover()).toEqual({ requeued: 1, failed: 0, dispatched: 1 });
    expect(dispatched).toEqual([job.id]);
    expect(await jobs.findById(job.id)).toMatchObject({
      status: "queued",
      errorCode: INTERRUPTED_ERROR_CODE,
    });

    expect(await processJob(deps, job.id)).toEqual({ outcome: "completed" });
    expect(await jobs.findById(job.id)).toMatchObject({
      attempts: 2,
      errorCode: null,
    });
  });

  it("gives up on a job that keeps being interrupted", async () => {
    const { jobs, variants } = context;
    const { job, variant } = await queueVariant(context, { original: null });
    await jobs.claim(job.id, new Date().toISOString());

    expect(await recover({}, { maxAttempts: 1 })).toEqual({
      requeued: 0,
      failed: 1,
      dispatched: 0,
    });
    expect((await jobs.findById(job.id))?.status).toBe("failed");
    expect((await variants.findById(variant.id))?.status).toBe("failed");
  });

  it("marks the asset failed when its metadata job is given up on", async () => {
    const { deps, jobs } = context;
    const { asset } = await queueVariant(context, { original: null });
    const job = await jobs.create({
      projectId: asset.projectId,
      assetId: asset.id,
      type: "inspect-metadata",
      input: { type: "inspect-metadata", assetId: asset.id },
    });
    await jobs.claim(job.id, new Date().toISOString());

    await recover({}, { maxAttempts: 1 });
    const updated = await new AssetRepository(deps.db).findById(asset.id);
    expect(updated?.processingStatus).toBe("failed");
  });

  it("leaves a job alone that started after the cutoff", async () => {
    const { jobs } = context;
    const { job } = await queueVariant(context, { original: null });
    await jobs.claim(job.id, new Date().toISOString());

    const cutoff = new Date(Date.now() - 60_000);
    expect(await recover({ processingStartedBefore: cutoff })).toEqual({
      requeued: 0,
      failed: 0,
      dispatched: 0,
    });
    expect((await jobs.findById(job.id))?.status).toBe("processing");
  });

  it("skips queued jobs the caller says the broker still holds", async () => {
    await queueVariant(context, { original: null });
    const result = await recover({ shouldDispatch: () => false });
    expect(result.dispatched).toBe(0);
  });

  it("leaves jobs queued when the broker cannot be reached", async () => {
    const { jobs } = context;
    const { job } = await queueVariant(context, { original: null });
    const unreachable = {
      dispatch: () => Promise.reject(new Error("not connected")),
    };
    await expect(recover({}, { dispatcher: unreachable })).rejects.toThrow(
      "not connected",
    );
    expect((await jobs.findById(job.id))?.status).toBe("queued");
  });
});

describe("isProcessingJobMessage", () => {
  it.each([[null], ["id"], [{}], [{ jobId: "" }], [{ jobId: 1 }]])(
    "rejects %j",
    (value) => expect(isProcessingJobMessage(value)).toBe(false),
  );
  it("accepts a job ID", () => {
    expect(isProcessingJobMessage({ jobId: "a" })).toBe(true);
  });
});
