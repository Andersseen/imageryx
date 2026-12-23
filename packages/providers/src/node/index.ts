/**
 * `@imageryx/providers/node`
 *
 * Node-only additions: `LocalStorageProvider` (real filesystem),
 * `SharpTransformationProvider` (native module), and versions of the
 * `create*` functions that also handle them. Neither can run in workerd:
 * import this subpath from `apps/self-hosted`, tooling scripts and tests,
 * never from a deployed Worker.
 */
export * from "../storage/local-storage.provider";
export * from "./sharp-transformation.provider";
export {
  type CreateProviderRegistryOptions,
  type CreateStorageProviderOptions,
  type ProviderRegistry,
} from "../registry/provider-registry";
export * from "./local-storage-registry";
