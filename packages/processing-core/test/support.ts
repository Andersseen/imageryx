import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ImageOperation,
  OutputImageFormat,
  TransformationProviderName,
} from "@imageryx/contracts";
import {
  PresetRepository,
  ProcessingJobRepository,
  VariantRepository,
} from "@imageryx/database";
import {
  createSqliteTestDatabase,
  insertTestAsset,
  insertTestProject,
} from "@imageryx/database/testing";
import {
  createTransformationProvider,
  LocalStorageProvider,
} from "@imageryx/providers/node";
import sharp from "sharp";
import type { ProcessingDeps } from "../src";

export interface TestContext {
  deps: ProcessingDeps;
  jobs: ProcessingJobRepository;
  variants: VariantRepository;
  teardown: () => Promise<void>;
}

/** Real SQLite, real files and real Sharp: the pieces this package is given in production. */
export async function createTestContext(): Promise<TestContext> {
  const database = await createSqliteTestDatabase();
  const directory = await mkdtemp(join(tmpdir(), "imageryx-processing-"));
  return {
    deps: {
      db: database.db,
      storage: new LocalStorageProvider({ rootDirectory: directory }),
      maxAttempts: 3,
      createTransformationProvider,
    },
    jobs: new ProcessingJobRepository(database.db),
    variants: new VariantRepository(database.db),
    teardown: async () => {
      await database.teardown();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export function createPng(width = 400, height = 300): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: "#1971c2" },
  })
    .png()
    .toBuffer();
}

/** Stores an original and queues the job that generates one variant of it. */
export async function queueVariant(
  { deps, jobs, variants }: TestContext,
  {
    original,
    operations = [{ type: "resize", width: 100, height: 100, fit: "cover" }],
    outputFormat = "webp",
    provider = "sharp",
  }: {
    original: Uint8Array | null;
    operations?: ImageOperation[];
    outputFormat?: OutputImageFormat;
    provider?: TransformationProviderName;
  },
) {
  const project = await insertTestProject(deps.db);
  const asset = await insertTestAsset(deps.db, project.id);
  if (original) {
    await deps.storage.put({ key: asset.storageKey, body: original });
  }
  const preset = await new PresetRepository(deps.db).create({
    projectId: project.id,
    name: "Test",
    slug: "test",
    operations,
    outputFormat,
  });
  const presetHash = "f".repeat(64);
  const variant = await variants.create({
    assetId: asset.id,
    presetId: preset.id,
    presetHash,
    provider,
    status: "pending",
  });
  const job = await jobs.create({
    projectId: project.id,
    assetId: asset.id,
    type: "generate-variant",
    input: {
      type: "generate-variant",
      assetId: asset.id,
      presetId: preset.id,
      presetHash,
      persist: true,
    },
  });
  return { asset, variant, job };
}
