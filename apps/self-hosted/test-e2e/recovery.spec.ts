import { execFileSync } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUADRANTS_JPEG } from "../test/support/fixtures";
import { SelfHostedSystem } from "./harness";

describe("recovery", () => {
  let system: SelfHostedSystem;
  let projectId: string;
  let thumbnailId: string;

  beforeAll(async () => {
    system = await SelfHostedSystem.create();
    const { project, thumbnail } = await system.createProject("recovery");
    projectId = project.id;
    thumbnailId = thumbnail.id;
  });
  afterAll(() => system?.dispose());

  it("finishes a job whose process was killed while running it", async () => {
    const asset = await system.uploadReady(
      projectId,
      "killed.jpg",
      QUADRANTS_JPEG,
    );
    // Reading a FIFO nobody writes to blocks, which holds the job in `processing` for certain.
    const original = system.storagePath(asset.storageKey);
    await rename(original, `${original}.aside`);
    execFileSync("mkfifo", [original]);

    const jobId = await system.requestVariant(asset.id, thumbnailId);
    await system.jobReaches(jobId, "processing");
    await system.stopApp("SIGKILL");
    expect((await system.readDatabase(jobId)).job).toMatchObject({
      status: "processing",
      attempts: 1,
    });

    await rm(original);
    await rename(`${original}.aside`, original);
    await system.startApp();

    const completed = await system.jobReaches(jobId, "completed");
    expect(completed.attempts).toBe(2);
    const { variants } = await system.readDatabase(jobId);
    expect(variants).toHaveLength(1);
    expect(variants[0]).toMatchObject({ status: "ready", width: 320 });
  });

  it("accepts work while the broker is down and runs it after both restart", async () => {
    const asset = await system.uploadReady(
      projectId,
      "offline.jpg",
      QUADRANTS_JPEG,
    );
    await system.broker.stop();

    const jobId = await system.requestVariant(asset.id, thumbnailId);
    expect((await system.readDatabase(jobId)).job?.status).toBe("queued");
    expect(system.logs).toContain("processing.queue_publish_failed");

    // Still down at boot: the API must come up regardless.
    await system.stopApp("SIGKILL");
    await system.startApp();
    expect((await system.readDatabase(jobId)).job?.status).toBe("queued");

    // No restart this time: the periodic sweep is what has to notice.
    await system.broker.restart();
    const completed = await system.jobReaches(jobId, "completed", 90_000);
    expect(completed.attempts).toBe(1);
  }, 150_000);

  it("shuts down cleanly on SIGTERM", async () => {
    expect(await system.stopApp("SIGTERM")).toBe(0);
  });
});
