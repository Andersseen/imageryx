import type { TransformationProviderName } from "@imageryx/contracts";
import type { DatabaseClient } from "@imageryx/database";
import type {
  StorageProvider,
  TransformationProvider,
} from "@imageryx/providers";

/**
 * Everything a job needs from its runtime. Transformation is a factory by
 * name, not a set of credentials: which providers exist, and what they need
 * (a Workers Images Binding, Cloudinary keys, Sharp), is the runtime's
 * business. The name comes from the variant row being generated.
 */
export interface ProcessingDeps {
  db: DatabaseClient;
  storage: StorageProvider;
  maxAttempts: number;
  createTransformationProvider: (
    name: TransformationProviderName,
  ) => TransformationProvider;
}
