import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerType } from "@hono/node-server";
import { serve } from "@hono/node-server";
import {
  createSqliteDatabaseClient,
  runSelfHostedMigrations,
} from "@imageryx/database/node";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  ImageAsset,
  ImagePreset,
  ImageVariant,
  ProcessingJob,
} from "@imageryx/contracts";
import {
  createTransformationProvider,
  LocalStorageProvider,
} from "@imageryx/providers/node";
import sharp from "sharp";
import { createSelfHostedApp } from "../src/app";
import { createProcessingMessageHandler } from "../src/processing/message-handler";
import { createSelfHostedRuntime } from "../src/runtime";
import { QUADRANTS_JPEG } from "./support/fixtures";
import { InProcessBroker } from "./support/in-process-broker";

/**
 * Boots the real Node runtime (no database mocks — a real temp SQLite
 * file, migrated the same way `pnpm db:migrate:self-hosted` migrates one)
 * on an ephemeral port and drives it over real HTTP, proving the
 * architecture end to end: health, readiness, and project CRUD through
 * the same `projectsRoute` api-worker uses in production.
 */
describe("self-hosted Node runtime", () => {
  const dir = mkdtempSync(join(tmpdir(), "imageryx-self-hosted-test-"));
  const dbPath = join(dir, "test.db");
  let server: ServerType;
  let baseUrl: string;
  let broker: InProcessBroker;

  /** Everything `src/index.ts` wires up, except Encore Pub/Sub itself. */
  function createApp() {
    const db = createSqliteDatabaseClient(dbPath);
    const storage = new LocalStorageProvider({
      rootDirectory: join(dir, "storage"),
    });
    broker = new InProcessBroker();
    broker.handler = createProcessingMessageHandler(
      { db, storage, maxAttempts: 3, createTransformationProvider },
      { concurrency: 2 },
    );
    return createSelfHostedApp({
      db,
      appEnv: "development",
      runtime: createSelfHostedRuntime({
        storage,
        dispatcher: broker,
        maxUploadSizeBytes: 1024 * 1024,
        deliveryUrl: "http://localhost/delivery",
        waitUntil: (promise) => void promise,
      }),
    });
  }

  beforeAll(async () => {
    await runSelfHostedMigrations(dbPath);
    const app = createApp();

    await new Promise<void>((resolveReady) => {
      server = serve({ fetch: app.fetch, port: 0 }, (info) => {
        baseUrl = `http://localhost:${info.port}`;
        resolveReady();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolveClosed) =>
      server.close(() => resolveClosed()),
    );
    rmSync(dir, { recursive: true, force: true });
  });

  it("GET /health reports a healthy self-hosted service", async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ service: "self-hosted", status: "healthy" });
  });

  it("GET /health/ready reports the node/sqlite runtime as ready", async () => {
    const response = await fetch(`${baseUrl}/health/ready`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      runtime: "node",
      database: "sqlite",
      status: "ready",
    });
  });

  let createdProjectId: string;

  it("POST /v1/projects creates a real project through the real api-worker route", async () => {
    const response = await fetch(`${baseUrl}/v1/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Self-Hosted Test",
        slug: "self-hosted-test",
      }),
    });
    expect(response.status).toBe(201);
    const project = (await response.json()) as {
      id: string;
      name: string;
      slug: string;
    };
    expect(project).toMatchObject({
      name: "Self-Hosted Test",
      slug: "self-hosted-test",
    });
    createdProjectId = project.id;
  });

  it("GET /v1/projects lists the created project", async () => {
    const response = await fetch(`${baseUrl}/v1/projects`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: { id: string }[] };
    expect(body.items.some((item) => item.id === createdProjectId)).toBe(true);
  });

  it("GET /v1/projects/:id returns the created project", async () => {
    const response = await fetch(`${baseUrl}/v1/projects/${createdProjectId}`);
    expect(response.status).toBe(200);
    const project = (await response.json()) as { slug: string };
    expect(project.slug).toBe("self-hosted-test");
  });

  const postJson = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  async function upload(filename: string): Promise<ImageAsset> {
    const form = new FormData();
    form.set("projectId", createdProjectId);
    form.set("visibility", "public");
    form.set(
      "file",
      new File([new Uint8Array(QUADRANTS_JPEG)], filename, {
        type: "image/jpeg",
      }),
    );
    const response = await fetch(`${baseUrl}/v1/assets/upload`, {
      method: "POST",
      body: form,
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { asset: ImageAsset }).asset;
  }

  async function createPreset(input: object): Promise<ImagePreset> {
    const response = await postJson("/v1/presets", {
      projectId: createdProjectId,
      ...input,
    });
    expect(response.status).toBe(201);
    return (await response.json()) as ImagePreset;
  }

  it("uploads, transforms and delivers an image through the shared routes", async () => {
    const asset = await upload("photo.jpg");
    await broker.drained();
    const preset = await createPreset({
      name: "Small",
      slug: "small",
      operations: [{ type: "resize", width: 60, height: 40, fit: "cover" }],
      outputFormat: "webp",
    });

    const requested = await postJson(`/v1/assets/${asset.id}/variants`, {
      presetId: preset.id,
    });
    expect(requested.status).toBe(202);
    const { processingJobId } = (await requested.json()) as {
      processingJobId: string;
    };
    await broker.drained();

    const job = (await (
      await fetch(`${baseUrl}/v1/processing-jobs/${processingJobId}`)
    ).json()) as ProcessingJob;
    expect(job.status).toBe("completed");

    const delivered = await fetch(
      `${baseUrl}/delivery/self-hosted-test/assets/${asset.path}/p/small`,
    );
    expect(delivered.status).toBe(200);
    expect(await sharp(await delivered.arrayBuffer()).metadata()).toMatchObject(
      { format: "webp", width: 60, height: 40 },
    );

    const original = await fetch(
      `${baseUrl}/delivery/self-hosted-test/assets/${asset.path}`,
    );
    expect(
      Buffer.from(await original.arrayBuffer()).equals(QUADRANTS_JPEG),
    ).toBe(true);
  });

  it("refuses what Sharp does not implement instead of simulating it", async () => {
    const asset = await upload("unsupported.jpg");
    await broker.drained();
    const blur = await createPreset({
      name: "Blur",
      slug: "blur",
      operations: [{ type: "blur", value: 5 }],
      outputFormat: "webp",
    });
    const before = broker.published.length;
    for (const preferredProvider of ["auto", "mock"]) {
      const response = await postJson(`/v1/assets/${asset.id}/variants`, {
        presetId: blur.id,
        preferredProvider,
      });
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    const variants = (await (
      await fetch(`${baseUrl}/v1/assets/${asset.id}/variants`)
    ).json()) as { items: ImageVariant[] };
    expect(variants.items).toEqual([]);
    expect(broker.published).toHaveLength(before);
  });

  it("still accepts an upload when the broker is unavailable, leaving the job queued", async () => {
    broker.available = false;
    const asset = await upload("queued.jpg");
    broker.available = true;
    const { items } = (await (
      await fetch(
        `${baseUrl}/v1/processing-jobs?projectId=${createdProjectId}&assetId=${asset.id}`,
      )
    ).json()) as { items: ProcessingJob[] };
    expect(items.map((job) => job.status)).toEqual(["queued"]);
  });

  it("says signed downloads are unavailable rather than issuing a dead link", async () => {
    const asset = await upload("signed.jpg");
    const response = await postJson(`/v1/assets/${asset.id}/download-url`, {});
    expect(response.status).toBe(501);
    expect(await response.json()).toMatchObject({
      error: { code: "signed_downloads_unavailable" },
    });
  });

  it("deletes a project's stored files along with it", async () => {
    const project = (await (
      await postJson("/v1/projects", { name: "Gone", slug: "gone" })
    ).json()) as { id: string };
    const kept = createdProjectId;
    createdProjectId = project.id;
    const asset = await upload("gone.jpg");
    createdProjectId = kept;
    await broker.drained();
    const file = join(dir, "storage", asset.storageKey);
    expect(existsSync(file)).toBe(true);

    const response = await fetch(
      `${baseUrl}/v1/projects/${project.id}?cascade=true`,
      { method: "DELETE" },
    );
    expect(response.ok).toBe(true);
    // Files are removed after the response, through `waitUntil`.
    await vi.waitFor(() => expect(existsSync(file)).toBe(false));
  });

  it("data survives a process restart (the same SQLite file, reopened by a fresh app instance)", async () => {
    await new Promise<void>((resolveClosed) =>
      server.close(() => resolveClosed()),
    );

    const reopenedApp = createApp();

    await new Promise<void>((resolveReady) => {
      server = serve({ fetch: reopenedApp.fetch, port: 0 }, (info) => {
        baseUrl = `http://localhost:${info.port}`;
        resolveReady();
      });
    });

    const response = await fetch(`${baseUrl}/v1/projects/${createdProjectId}`);
    expect(response.status).toBe(200);
    const project = (await response.json()) as { slug: string };
    expect(project.slug).toBe("self-hosted-test");
  });
});
