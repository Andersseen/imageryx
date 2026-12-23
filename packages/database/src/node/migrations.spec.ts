import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VariantRepository } from "../repositories/variant.repository";
import { PresetRepository } from "../repositories/preset.repository";
import { insertTestAsset, insertTestProject } from "../testing/fixtures";
import {
  readMigrationFiles,
  readSelfHostedMigrationFiles,
} from "./migration-files";
import {
  getSelfHostedMigrationStatus,
  runSelfHostedMigrations,
} from "./migrations";
import { createSqliteDatabaseClient } from "./sqlite-database-client";

describe("self-hosted migrations", () => {
  let directory: string;
  let path: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "imageryx-migrations-"));
    path = join(directory, "test.db");
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it("adds the self-hosted files after the shared ones, which D1 alone gets", () => {
    const shared = readMigrationFiles().map((file) => file.name);
    const all = readSelfHostedMigrationFiles().map((file) => file.name);
    expect(all.slice(0, shared.length)).toEqual(shared);
    expect(all.slice(shared.length)).toEqual([
      "self-hosted/0001_allow_sharp_variant_provider.sql",
    ]);
    expect(readMigrationFiles().some((f) => f.sql.includes("'sharp'"))).toBe(
      false,
    );
  });

  it("upgrades a database that stopped at the shared migrations, keeping its variants", async () => {
    // What a Phase A install looks like: shared migrations applied and recorded, nothing else.
    const raw = new DatabaseSync(path);
    raw.exec(
      "CREATE TABLE _imageryx_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
    );
    for (const file of readMigrationFiles()) {
      raw.exec(file.sql);
      raw
        .prepare("INSERT INTO _imageryx_migrations VALUES (?, 'x')")
        .run(file.name);
    }
    raw.close();

    const before = createSqliteDatabaseClient(path);
    const project = await insertTestProject(before);
    const asset = await insertTestAsset(before, project.id);
    const preset = await new PresetRepository(before).create({
      projectId: project.id,
      name: "P",
      slug: "p",
      operations: [],
      outputFormat: "webp",
    });
    const row = {
      assetId: asset.id,
      presetId: preset.id,
      status: "pending",
    } as const;
    const existing = await new VariantRepository(before).create({
      ...row,
      presetHash: "a",
      provider: "builtin",
    });
    const indexes = () =>
      before.query(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'variants' ORDER BY name",
      );
    const indexesBefore = await indexes();
    await expect(
      new VariantRepository(before).create({
        ...row,
        presetHash: "b",
        provider: "sharp",
      }),
    ).rejects.toThrow();

    const { applied } = await runSelfHostedMigrations(path);
    expect(applied).toHaveLength(1);
    expect(
      (await getSelfHostedMigrationStatus(path)).every((m) => m.applied),
    ).toBe(true);

    const variants = new VariantRepository(before);
    expect(await variants.findById(existing.id)).toEqual(existing);
    const sharp = await variants.create({
      ...row,
      presetHash: "b",
      provider: "sharp",
    });
    expect(sharp.provider).toBe("sharp");
    expect(await indexes()).toEqual(indexesBefore);
    before.close();
  });
});
