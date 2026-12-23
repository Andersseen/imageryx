import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isCloseTo,
  pixelAt,
  QUADRANTS_JPEG,
  TRUNCATED_JPEG,
} from "../test/support/fixtures";
import { SelfHostedSystem, waitFor } from "./harness";

describe("processing through Encore Pub/Sub", () => {
  let system: SelfHostedSystem;
  let projectId: string;
  let thumbnailId: string;

  beforeAll(async () => {
    system = await SelfHostedSystem.create();
    const { project, thumbnail } = await system.createProject("demo");
    projectId = project.id;
    thumbnailId = thumbnail.id;
  });
  afterAll(() => system?.dispose());

  it("turns an uploaded JPEG into a real, retrievable 320x320 WebP", async () => {
    const asset = await system.uploadReady(
      projectId,
      "photo.jpg",
      QUADRANTS_JPEG,
    );
    expect(asset).toMatchObject({
      processingStatus: "ready",
      width: 1200,
      height: 800,
    });

    const jobId = await system.requestVariant(asset.id, thumbnailId);
    await system.jobReaches(jobId, "completed");

    const { job, variants } = await system.readDatabase(jobId);
    expect(job).toMatchObject({
      status: "completed",
      attempts: 1,
      errorCode: null,
    });
    expect(variants).toHaveLength(1);
    const [variant] = variants;
    expect(variant).toMatchObject({
      provider: "sharp",
      status: "ready",
      mimeType: "image/webp",
      width: 320,
      height: 320,
    });

    const response = await fetch(
      `${system.url}/delivery/demo/assets/${asset.path}/p/thumb`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    const delivered = new Uint8Array(await response.arrayBuffer());

    // Judged by decoding the bytes, not by what the database claims about them.
    const metadata = await sharp(delivered).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 320, height: 320 });
    expect(isCloseTo(await pixelAt(delivered, 0.2, 0.2), [224, 49, 49])).toBe(
      true,
    );
    expect(isCloseTo(await pixelAt(delivered, 0.8, 0.8), [240, 140, 0])).toBe(
      true,
    );

    const stored = await readFile(system.storagePath(variant!.storageKey!));
    expect(stored.equals(delivered)).toBe(true);
    expect(variant!.sizeBytes).toBe(stored.byteLength);
  });

  it("refuses a file that is not an image before any job exists", async () => {
    const response = await system.upload(
      projectId,
      "fake.jpg",
      new TextEncoder().encode("this is not a jpeg"),
    );
    expect(response.status).toBe(415);
  });

  it("fails an image whose data is corrupt once, for good, and says why", async () => {
    const asset = await system.uploadReady(
      projectId,
      "corrupt.jpg",
      TRUNCATED_JPEG,
    );
    const jobId = await system.requestVariant(asset.id, thumbnailId);
    await system.jobReaches(jobId, "failed");

    const { job, variants } = await system.readDatabase(jobId);
    expect(job).toMatchObject({
      attempts: 1,
      errorCode: "invalid_image_content",
    });
    expect(variants[0]).toMatchObject({ status: "failed", storageKey: null });
    // Acknowledged, so the broker will not deliver it again.
    await waitFor(
      "the queue to drain",
      async () => (await system.broker.outstanding()) === 0,
    );
    const delivery = await fetch(
      `${system.url}/delivery/demo/assets/${asset.path}/p/thumb`,
    );
    expect(delivery.status).toBe(404);
  });

  it("runs a job once however many times its message is delivered", async () => {
    const asset = await system.uploadReady(
      projectId,
      "duplicate.jpg",
      QUADRANTS_JPEG,
    );
    const jobId = await system.requestVariant(asset.id, thumbnailId);
    await Promise.all(
      Array.from({ length: 10 }, () => system.broker.publish({ jobId })),
    );
    await system.jobReaches(jobId, "completed");
    const first = (await system.readDatabase(jobId)).variants[0]!;

    await system.broker.publish({ jobId });
    await waitFor(
      "the duplicates to be consumed",
      async () => (await system.broker.outstanding()) === 0,
    );

    const { job, variants } = await system.readDatabase(jobId);
    expect(job).toMatchObject({ status: "completed", attempts: 1 });
    expect(variants).toEqual([first]);
    const skipped = system.logs
      .split("\n")
      .filter((line) => line.includes(jobId) && line.includes('"skipped"'));
    expect(skipped).toHaveLength(11);
  });

  it("drops a malformed message and keeps consuming", async () => {
    await system.broker.publish({ nonsense: true });
    await waitFor("the malformed message to be reported", async () =>
      system.logs.includes("processing.message.invalid"),
    );
    await waitFor(
      "the queue to drain",
      async () => (await system.broker.outstanding()) === 0,
    );
    await system.uploadReady(projectId, "after.jpg", QUADRANTS_JPEG);
  });
});
