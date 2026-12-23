import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type {
  ImageAsset,
  ImagePreset,
  ImageVariant,
  Project,
  ProcessingJob,
} from "@imageryx/contracts";
import {
  createSqliteDatabaseClient,
  runSelfHostedMigrations,
} from "@imageryx/database/node";
import {
  AssetRepository,
  ProcessingJobRepository,
  VariantRepository,
} from "@imageryx/database";

const run = promisify(execFile);
const APP_ROOT = fileURLToPath(new URL("..", import.meta.url));
const NSQ_IMAGE = "nsqio/nsq:v1.3.0";

/**
 * Only what the app needs to start. Vitest's own variables must not get
 * through: the Encore SDK switches to its test mode when it sees them.
 */
function inheritedEnv(): NodeJS.ProcessEnv {
  const names = ["PATH", "HOME", "TMPDIR", "ENCORE_BIN", "ENCORE_RUNTIME_LIB"];
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => names.includes(name)),
  );
}

/** Polls until `check` returns something, or fails saying what it was waiting for. */
export async function waitFor<T>(
  what: string,
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A real nsqd in Docker, configured like infra/compose.yaml's. Fixed ports, so it can come back at the same address. */
class Broker {
  private constructor(
    private readonly container: string,
    readonly tcpPort: number,
    private readonly httpPort: number,
  ) {}

  static async start(): Promise<Broker> {
    const [tcpPort, httpPort] = [await freePort(), await freePort()];
    const { stdout } = await run("docker", [
      ...["run", "--detach"],
      ...["--publish", `127.0.0.1:${tcpPort}:4150`],
      ...["--publish", `127.0.0.1:${httpPort}:4151`],
      ...[NSQ_IMAGE, "/nsqd", "--data-path=/data", "--mem-queue-size=0"],
    ]);
    const broker = new Broker(stdout.trim(), tcpPort, httpPort);
    await broker.ready();
    return broker;
  }

  private async ready(): Promise<void> {
    await waitFor("nsqd to answer", async () => {
      try {
        return (await fetch(`http://127.0.0.1:${this.httpPort}/ping`)).ok;
      } catch {
        return false;
      }
    });
  }

  async stop(): Promise<void> {
    await run("docker", ["stop", this.container]);
  }

  async restart(): Promise<void> {
    await run("docker", ["start", this.container]);
    await this.ready();
  }

  async remove(): Promise<void> {
    await run("docker", ["rm", "--force", "--volumes", this.container]);
  }

  /** Publishes a message body straight to nsqd, bypassing Imageryx and the Encore SDK. */
  async publish(message: unknown): Promise<void> {
    const response = await fetch(
      `http://127.0.0.1:${this.httpPort}/pub?topic=processing-jobs`,
      { method: "POST", body: JSON.stringify(message) },
    );
    if (!response.ok) throw new Error(`nsqd refused: ${response.status}`);
  }

  /** Messages the subscription has not finished with, whatever state they are in. */
  async outstanding(): Promise<number> {
    const response = await fetch(
      `http://127.0.0.1:${this.httpPort}/stats?format=json&topic=processing-jobs`,
    );
    const { topics } = (await response.json()) as {
      topics: {
        depth: number;
        channels: {
          depth: number;
          in_flight_count: number;
          deferred_count: number;
        }[];
      }[];
    };
    return topics
      .flatMap((topic) => [
        topic.depth,
        ...topic.channels.map(
          (channel) =>
            channel.depth + channel.in_flight_count + channel.deferred_count,
        ),
      ])
      .reduce((sum, count) => sum + count, 0);
  }
}

/** The whole self-hosted system: real process, real Encore SDK, real nsqd, real SQLite and storage directories. */
export class SelfHostedSystem {
  private child: ChildProcess | null = null;

  private constructor(
    readonly broker: Broker,
    private readonly directory: string,
    private readonly port: number,
  ) {}

  static async create(): Promise<SelfHostedSystem> {
    const directory = mkdtempSync(join(tmpdir(), "imageryx-e2e-"));
    await runSelfHostedMigrations(join(directory, "imageryx.db"));
    const system = new SelfHostedSystem(
      await Broker.start(),
      directory,
      await freePort(),
    );
    try {
      const infra = readFileSync(join(APP_ROOT, "infra/local.json"), "utf-8");
      await writeFile(
        join(directory, "infra.json"),
        infra.replace("127.0.0.1:4150", `127.0.0.1:${system.broker.tcpPort}`),
      );
      await system.startApp();
      return system;
    } catch (error) {
      await system.dispose();
      throw error;
    }
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get logs(): string {
    return readFileSync(join(this.directory, "app.log"), "utf-8");
  }

  storagePath(key: string): string {
    return join(this.directory, "storage", key);
  }

  async startApp(): Promise<void> {
    const log = createWriteStream(join(this.directory, "app.log"), {
      flags: "a",
    });
    // `node --import tsx`, not the `tsx` binary: that one is a parent process, and killing it
    // would leave the real one running.
    const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: APP_ROOT,
      env: {
        ...inheritedEnv(),
        ENCORE_INFRA_CONFIG_PATH: join(this.directory, "infra.json"),
        DATABASE_PATH: join(this.directory, "imageryx.db"),
        LOCAL_STORAGE_PATH: join(this.directory, "storage"),
        PORT: String(this.port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });

    await waitFor("the app to be ready", async () => {
      if (child.exitCode !== null) {
        throw new Error(`the app exited with ${child.exitCode}:\n${this.logs}`);
      }
      try {
        return (await fetch(`${this.url}/health/ready`)).ok;
      } catch {
        return false;
      }
    });
  }

  /** Resolves with the exit code, or `null` when a signal ended the process. */
  async stopApp(signal: "SIGTERM" | "SIGKILL"): Promise<number | null> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      return child?.exitCode ?? null;
    }
    const exited = new Promise<number | null>((resolve) =>
      child.once("exit", resolve),
    );
    child.kill(signal);
    return exited;
  }

  async dispose(): Promise<void> {
    await this.stopApp("SIGKILL");
    await this.broker.remove();
    rmSync(this.directory, { recursive: true, force: true });
  }

  /** A second connection to the app's database, for asserting on rows rather than on what the API says. */
  async readDatabase(jobId: string): Promise<{
    job: ProcessingJob | null;
    asset: ImageAsset | null;
    variants: ImageVariant[];
  }> {
    const db = createSqliteDatabaseClient(join(this.directory, "imageryx.db"));
    try {
      const job = await new ProcessingJobRepository(db).findById(jobId);
      const assetId = job?.assetId;
      return {
        job,
        asset: assetId ? await new AssetRepository(db).findById(assetId) : null,
        variants: assetId
          ? await new VariantRepository(db).listByAsset(assetId)
          : [],
      };
    } finally {
      db.close();
    }
  }

  async post<T>(path: string, body?: unknown, expected = [200, 201, 202]) {
    const response = await fetch(`${this.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (!expected.includes(response.status)) {
      throw new Error(
        `POST ${path}: ${response.status} ${await response.text()}`,
      );
    }
    return (await response.json()) as T;
  }

  async createProject(slug: string): Promise<{
    project: Project;
    thumbnail: ImagePreset;
  }> {
    const project = await this.post<Project>("/v1/projects", {
      name: slug,
      slug,
    });
    const thumbnail = await this.post<ImagePreset>("/v1/presets", {
      projectId: project.id,
      name: "Thumb",
      slug: "thumb",
      operations: [{ type: "resize", width: 320, height: 320, fit: "cover" }],
      outputFormat: "webp",
      quality: 80,
    });
    return { project, thumbnail };
  }

  upload(
    projectId: string,
    filename: string,
    bytes: Uint8Array,
    type = "image/jpeg",
  ): Promise<Response> {
    const form = new FormData();
    form.set("projectId", projectId);
    form.set("visibility", "public");
    form.set("file", new File([new Uint8Array(bytes)], filename, { type }));
    return fetch(`${this.url}/v1/assets/upload`, {
      method: "POST",
      body: form,
    });
  }

  /** Uploads and waits for the metadata job, itself delivered through Encore Pub/Sub. */
  async uploadReady(
    projectId: string,
    filename: string,
    bytes: Uint8Array,
  ): Promise<ImageAsset> {
    const response = await this.upload(projectId, filename, bytes);
    if (response.status !== 201) {
      throw new Error(`upload: ${response.status} ${await response.text()}`);
    }
    const { processingJobId } = (await response.json()) as {
      processingJobId: string;
    };
    await this.jobReaches(processingJobId, "completed");
    const { asset } = await this.readDatabase(processingJobId);
    return asset!;
  }

  /** Asks for a variant and returns the ID of the job now generating it. */
  async requestVariant(assetId: string, presetId: string): Promise<string> {
    const { processingJobId } = await this.post<{ processingJobId: string }>(
      `/v1/assets/${assetId}/variants`,
      { presetId, persist: true },
    );
    return processingJobId;
  }

  jobReaches(
    jobId: string,
    status: ProcessingJob["status"],
    timeoutMs?: number,
  ): Promise<ProcessingJob> {
    return waitFor(
      `job ${jobId} to be ${status}`,
      async () => {
        const response = await fetch(`${this.url}/v1/processing-jobs/${jobId}`);
        const job = (await response.json()) as ProcessingJob;
        return job.status === status && job;
      },
      timeoutMs,
    );
  }
}
