import { mkdir, rename, rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUADRANTS_JPEG } from "../test/support/fixtures";
import { SelfHostedSystem } from "./harness";

describe("redelivery by Encore Pub/Sub", () => {
  let system: SelfHostedSystem;

  beforeAll(async () => {
    system = await SelfHostedSystem.create();
  });
  afterAll(() => system?.dispose());

  // Slow because it is real: Encore's NSQ transport waits a fixed 90 seconds before redelivering.
  it(
    "retries a transient failure and succeeds on the next delivery",
    { timeout: 180_000 },
    async () => {
      const { project, thumbnail } = await system.createProject("retry");
      const asset = await system.uploadReady(
        project.id,
        "photo.jpg",
        QUADRANTS_JPEG,
      );

      // A directory where the file should be: reading it is an I/O error, not a missing original.
      const original = system.storagePath(asset.storageKey);
      await rename(original, `${original}.aside`);
      await mkdir(original);

      const jobId = await system.requestVariant(asset.id, thumbnail.id);
      const failed = await system.jobReaches(jobId, "failed");
      expect(failed).toMatchObject({
        attempts: 1,
        errorCode: "processing_failed",
      });
      expect(await system.broker.outstanding()).toBe(1);

      await rm(original, { recursive: true });
      await rename(`${original}.aside`, original);

      const completed = await system.jobReaches(jobId, "completed", 150_000);
      expect(completed.attempts).toBe(2);
      expect((await system.readDatabase(jobId)).variants[0]).toMatchObject({
        status: "ready",
        width: 320,
        height: 320,
      });
    },
  );
});
