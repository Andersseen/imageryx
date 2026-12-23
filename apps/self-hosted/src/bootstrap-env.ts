import { fileURLToPath } from "node:url";

/**
 * Imported before anything from the Encore SDK (see ./index.ts): its native
 * runtime reads these variables once, as it loads. Values that are already
 * set win, so a container image, or Encore's own tooling, can supply them.
 */
const env = process.env;

const encoreConfigured =
  env.ENCORE_INFRA_CONFIG_PATH ||
  env.ENCORE_RUNTIME_CONFIG ||
  env.ENCORE_RUNTIME_CONFIG_PATH;
if (!encoreConfigured) {
  env.ENCORE_INFRA_CONFIG_PATH = fileURLToPath(
    new URL("../infra/local.json", import.meta.url),
  );
}

// Loopback unless told otherwise: the self-hosted API has no authentication yet.
env.ENCORE_LISTEN_ADDR ??= `${env.HOST || "127.0.0.1"}:${env.PORT || "8790"}`;
