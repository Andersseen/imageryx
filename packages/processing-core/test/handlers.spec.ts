import { AssetRepository } from "@imageryx/database";
import { insertTestAsset, insertTestProject } from "@imageryx/database/testing";
import { readStorageBodyToBytes } from "@imageryx/providers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { processJob } from "../src";
import { createPng, createTestContext, queueVariant } from "./support";
import type { TestContext } from "./support";

describe("job handlers", () => {
  let context: TestContext;
  beforeEach(async () => {
    context = await createTestContext();
  });
  afterEach(() => context.teardown());

  async function queueInspection(original: Uint8Array | null) {
    const { deps, jobs } = context;
    const project = await insertTestProject(deps.db);
    const asset = await insertTestAsset(deps.db, project.id, {
      processingStatus: "pending",
    });
    if (original) {
      await deps.storage.put({ key: asset.storageKey, body: original });
    }
    const job = await jobs.create({
      projectId: project.id,
      assetId: asset.id,
      type: "inspect-metadata",
      input: { type: "inspect-metadata", assetId: asset.id },
    });
    return { asset, job };
  }

  it("inspects an original and marks the asset ready", async () => {
    const { asset, job } = await queueInspection(await createPng(640, 480));
    expect(await processJob(context.deps, job.id)).toEqual({
      outcome: "completed",
    });
    expect(
      await new AssetRepository(context.deps.db).findById(asset.id),
    ).toMatchObject({ processingStatus: "ready", width: 640, height: 480 });
  });

  it("marks the asset failed when its original is missing", async () => {
    const { asset, job } = await queueInspection(null);
    expect(await processJob(context.deps, job.id)).toMatchObject({
      outcome: "failed",
      retryable: false,
    });
    const updated = await new AssetRepository(context.deps.db).findById(
      asset.id,
    );
    expect(updated?.processingStatus).toBe("failed");
  });

  it("optimizes an SVG with the builtin provider", async () => {
    const { deps, variants } = context;
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><!-- note --><path d="M0 0h9"/></svg>';
    const { job, variant } = await queueVariant(context, {
      original: new TextEncoder().encode(svg),
      operations: [{ type: "svgOptimize" }],
      outputFormat: "svg",
      provider: "builtin",
    });
    expect(await processJob(deps, job.id)).toEqual({ outcome: "completed" });
    const ready = await variants.findById(variant.id);
    const stored = await deps.storage.get(ready!.storageKey!);
    const output = new TextDecoder().decode(
      await readStorageBodyToBytes(stored!.body),
    );
    expect(output).toContain("<path");
    expect(output).not.toContain("note");
  });

  it("labels the mock provider's result as a stand-in", async () => {
    const { deps, variants } = context;
    const { job, variant } = await queueVariant(context, {
      original: await createPng(),
      provider: "mock",
    });
    expect(await processJob(deps, job.id)).toEqual({ outcome: "completed" });
    const ready = await variants.findById(variant.id);
    expect(ready).toMatchObject({
      status: "ready",
      provider: "mock",
      mimeType: "image/svg+xml",
    });
  });

  it("does not transform an asset deleted after the request", async () => {
    const { deps } = context;
    const { asset, job } = await queueVariant(context, {
      original: await createPng(),
    });
    await deps.db.execute("UPDATE assets SET deleted_at = ? WHERE id = ?", [
      new Date().toISOString(),
      asset.id,
    ]);
    expect(await processJob(deps, job.id)).toEqual({
      outcome: "failed",
      retryable: false,
      code: "deleted_asset",
    });
  });

  it("fails a job type that is not implemented, permanently", async () => {
    const { deps, jobs } = context;
    const project = await insertTestProject(deps.db);
    const asset = await insertTestAsset(deps.db, project.id);
    const job = await jobs.create({
      projectId: project.id,
      type: "strip-metadata",
      input: { type: "strip-metadata", assetId: asset.id, mode: "strip" },
    });
    expect(await processJob(deps, job.id)).toEqual({
      outcome: "failed",
      retryable: false,
      code: "unsupported_job_type",
    });
  });
});
