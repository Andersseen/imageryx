import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const MIGRATIONS_DIR = join(PACKAGE_ROOT, "migrations");
const SELF_HOSTED_MIGRATIONS_DIR = join(PACKAGE_ROOT, "migrations-self-hosted");

export interface MigrationFile {
  name: string;
  sql: string;
}

/**
 * Reads every `NNNN_*.sql` migration file in numeric filename order — the
 * same order `wrangler d1 migrations apply` uses. Shared by the D1 test
 * harness (`../testing/create-test-database.ts`, Miniflare-backed) and the
 * SQLite self-host migration runner (`./migrations.ts`) so both ever read
 * migrations exactly one way.
 */
export function readMigrationFiles(): MigrationFile[] {
  return readDirectory(MIGRATIONS_DIR);
}

/**
 * The shared migrations followed by the ones only a self-hosted SQLite
 * database gets. The latter live outside `migrations/` because CI applies
 * everything in there to the production D1 database; they are recorded with
 * a `self-hosted/` prefix so the two numberings cannot collide.
 */
export function readSelfHostedMigrationFiles(): MigrationFile[] {
  return [
    ...readMigrationFiles(),
    ...readDirectory(SELF_HOSTED_MIGRATIONS_DIR).map((file) => ({
      ...file,
      name: `self-hosted/${file.name}`,
    })),
  ];
}

function readDirectory(directory: string): MigrationFile[] {
  return readdirSync(directory)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => ({
      name: file,
      sql: readFileSync(join(directory, file), "utf-8"),
    }));
}
