import { readStorageBodyToBytes } from "@imageryx/providers";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumeProcessingJob, processJob, runJobUntilSettled } from "../src";
import { createPng, createTestContext, queueVariant } from "./support";
import type { TestContext } from "./support";

describe("consumeProcessingJob", () => {
  let context: TestContext;

  beforeEach(async () => {
    context = await createTestContext();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await context.teardown();
  });

  it("persists a genuinely transformed image and acknowledges", async () => {
    const { deps, jobs, variants } = context;
    const { job, variant } = await queueVariant(context, {
      original: await createPng(),
    });

    expect(await consumeProcessingJob(deps, job.id)).toBe("ack");

    expect(await jobs.findById(job.id)).toMatchObject({
      status: "completed",
      attempts: 1,
    });
    const ready = await variants.findById(variant.id);
    expect(ready).toMatchObject({ status: "ready", width: 100, height: 100 });
    const stored = await deps.storage.get(ready!.storageKey!);
    const bytes = await readStorageBodyToBytes(stored!.body);
    expect(await sharp(bytes).metadata()).toMatchObject({
      format: "webp",
      width: 100,
      height: 100,
    });
  });

  it("does the work once when the same job is delivered concurrently", async () => {
    const { deps, jobs } = context;
    const { job } = await queueVariant(context, {
      original: await createPng(),
    });
    const put = vi.spyOn(deps.storage, "put");

    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => processJob(deps, job.id)),
    );

    expect(outcomes.filter((o) => o.outcome === "completed")).toHaveLength(1);
    expect(outcomes.filter((o) => o.outcome === "skipped")).toHaveLength(4);
    expect(put).toHaveBeenCalledTimes(1);
    expect((await jobs.findById(job.id))?.attempts).toBe(1);
  });

  it.each([
    ["bytes that are not an image", new TextEncoder().encode("nope")],
    ["a missing original", null],
  ])("acknowledges %s as a permanent failure", async (_label, original) => {
    const { deps, jobs, variants } = context;
    const { job, variant } = await queueVariant(context, { original });

    expect(await consumeProcessingJob(deps, job.id)).toBe("ack");
    expect(await jobs.findById(job.id)).toMatchObject({
      status: "failed",
      attempts: 1,
      errorCode: original ? "invalid_image_content" : "missing_resource",
    });
    expect((await variants.findById(variant.id))?.status).toBe("failed");
  });

  it("asks for a retry on a transient error until the attempts run out", async () => {
    const { deps, jobs } = context;
    const { job } = await queueVariant(context, {
      original: await createPng(),
    });
    vi.spyOn(deps.storage, "get").mockRejectedValue(new Error("EIO: secret"));

    expect(await consumeProcessingJob(deps, job.id)).toBe("retry");
    expect(await consumeProcessingJob(deps, job.id)).toBe("retry");
    expect(await consumeProcessingJob(deps, job.id)).toBe("ack");
    const failed = await jobs.findById(job.id);
    expect(failed).toMatchObject({ status: "failed", attempts: 3 });
    expect(failed?.errorMessage).not.toContain("secret");
  });

  it("completes on the retry after a transient error", async () => {
    const { deps, jobs, variants } = context;
    const { job, variant } = await queueVariant(context, {
      original: await createPng(),
    });
    vi.spyOn(deps.storage, "get").mockRejectedValueOnce(new Error("EIO"));

    expect(await runJobUntilSettled(deps, job.id)).toEqual({
      outcome: "completed",
    });
    expect(await jobs.findById(job.id)).toMatchObject({
      status: "completed",
      attempts: 2,
      errorCode: null,
    });
    expect((await variants.findById(variant.id))?.status).toBe("ready");
  });

  it("asks for a retry when the database itself fails", async () => {
    const { deps } = context;
    vi.spyOn(deps.db, "queryOne").mockRejectedValue(new Error("disk I/O"));
    expect(await consumeProcessingJob(deps, "any")).toBe("retry");
  });

  it("never runs a cancelled job", async () => {
    const { deps, jobs } = context;
    const { job } = await queueVariant(context, {
      original: await createPng(),
    });
    await jobs.update(job.id, { status: "cancelled" });

    expect(await processJob(deps, job.id)).toEqual({
      outcome: "skipped",
      reason: "cancelled",
    });
    expect((await jobs.findById(job.id))?.status).toBe("cancelled");
  });

  it("acknowledges a job that does not exist", async () => {
    expect(await consumeProcessingJob(context.deps, "missing")).toBe("ack");
  });
});
