import type { TransformationProviderName } from "@imageryx/contracts";
import { ProviderUnavailableError } from "@imageryx/image-core";
import {
  createStorageProvider as createStorageProviderBase,
  createTransformationProvider as createTransformationProviderBase,
  type CreateProviderRegistryOptions,
  type CreateStorageProviderOptions,
  type CreateTransformationProviderOptions,
  type ProviderRegistry,
} from "../registry/provider-registry";
import { LocalStorageProvider } from "../storage/local-storage.provider";
import type { StorageProvider } from "../storage/storage-provider";
import type { TransformationProvider } from "../transformations/transformation-provider";
import { SharpTransformationProvider } from "./sharp-transformation.provider";

/** Node-only superset of the Workers-safe registry: adds the `'local'` (filesystem) storage case. */
export function createStorageProvider(
  options: CreateStorageProviderOptions,
): StorageProvider {
  if (options.config.storageProvider === "local") {
    if (!options.config.localStoragePath) {
      throw new ProviderUnavailableError(
        "local storage provider requires a configured localStoragePath",
      );
    }
    return new LocalStorageProvider({
      rootDirectory: options.config.localStoragePath,
    });
  }
  return createStorageProviderBase(options);
}

/** Node-only superset of the Workers-safe factory: adds `'sharp'`. */
export function createTransformationProvider(
  name: TransformationProviderName,
  options?: CreateTransformationProviderOptions,
): TransformationProvider {
  if (name === "sharp") return new SharpTransformationProvider();
  return createTransformationProviderBase(name, options);
}

export function createProviderRegistry(
  options: CreateProviderRegistryOptions,
): ProviderRegistry {
  const transformationOptions: CreateTransformationProviderOptions = {
    cloudinary: options.config.cloudinary,
    fetch: globalThis.fetch.bind(globalThis),
  };
  return {
    storage: createStorageProvider(options),
    transformation: createTransformationProvider(
      options.config.transformationProvider,
      transformationOptions,
    ),
    advancedTransformation: options.config.advancedTransformationProvider
      ? createTransformationProvider(
          options.config.advancedTransformationProvider,
          transformationOptions,
        )
      : null,
  };
}
