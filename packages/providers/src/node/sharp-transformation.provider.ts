import type {
  ImageOperation,
  ImagePosition,
  OutputImageFormat,
  ResizeOperation,
} from "@imageryx/contracts";
import {
  computeSha256Checksum,
  InvalidImageContentError,
  ProviderUnavailableError,
  UnsupportedOperationError,
  type TransformationProviderCapabilities,
} from "@imageryx/image-core";
import sharp, { type ResizeOptions } from "sharp";
import type {
  ProviderSupportResult,
  TransformationInput,
  TransformationProvider,
  TransformationResult,
} from "../transformations/transformation-provider";

/**
 * Deliberately small: resizing and WebP output. A preset asking for anything
 * else is rejected up front by provider selection (`unsupported_operation`)
 * rather than partially applied. `quality`/`format` operations carry no
 * information of their own — preset validation requires them to match the
 * preset's top-level fields, which is where they are read from.
 */
export const SHARP_CAPABILITIES: TransformationProviderCapabilities = {
  provider: "sharp",
  supportedOperations: ["resize", "format", "quality"],
  supportedOutputFormats: ["auto", "webp"],
  supportsPersistentOutput: true,
  supportsRemoteSources: false,
  supportsDynamicDelivery: false,
};

/**
 * What Sharp may decode, by its own detection of the bytes rather than the
 * declared MIME type. Leaves out SVG (and PDF, etc.) on purpose: rasterizing
 * an untrusted vector document is a much larger attack surface than decoding
 * a bitmap, and SVG presets go to the `builtin` provider anyway. `heif` is
 * how Sharp reports AVIF.
 */
const DECODABLE_FORMATS = new Set(["jpeg", "png", "webp", "gif", "heif"]);

/** Upper bound on one transform, far below the self-hosted runtime's stale-job threshold. */
const TRANSFORM_TIMEOUT_SECONDS = 60;

const FIT_OPTIONS: Record<ResizeOperation["fit"], ResizeOptions> = {
  cover: { fit: "cover" },
  contain: { fit: "inside" },
  "scale-down": { fit: "inside", withoutEnlargement: true },
  crop: { fit: "cover", withoutEnlargement: true },
  pad: { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } },
};

const POSITIONS: Record<ImagePosition, string> = {
  center: "centre",
  top: "top",
  bottom: "bottom",
  left: "left",
  right: "right",
  "top-left": "left top",
  "top-right": "right top",
  "bottom-left": "left bottom",
  "bottom-right": "right bottom",
};

function toResizeOptions(operation: ResizeOperation): ResizeOptions {
  const options: ResizeOptions = {
    ...FIT_OPTIONS[operation.fit],
    width: operation.width,
    height: operation.height,
  };
  if (operation.withoutEnlargement) options.withoutEnlargement = true;
  if (operation.position) options.position = POSITIONS[operation.position];
  return options;
}

/**
 * Real, in-process raster transformation for Node runtimes. Sharp is a
 * native module and cannot run in workerd, so this lives behind
 * `@imageryx/providers/node`, like `LocalStorageProvider`.
 */
export class SharpTransformationProvider implements TransformationProvider {
  readonly name = "sharp" as const;
  readonly capabilities = SHARP_CAPABILITIES;

  supports(
    operations: readonly ImageOperation[],
    outputFormat: OutputImageFormat,
  ): ProviderSupportResult {
    const unsupportedOperations = operations
      .map((op) => op.type)
      .filter((type) => !this.capabilities.supportedOperations.includes(type));
    const unsupportedOutputFormat =
      !this.capabilities.supportedOutputFormats.includes(outputFormat);
    return {
      supported: unsupportedOperations.length === 0 && !unsupportedOutputFormat,
      unsupportedOperations,
      unsupportedOutputFormat,
    };
  }

  async transform(input: TransformationInput): Promise<TransformationResult> {
    const support = this.supports(input.operations, input.outputFormat);
    if (!support.supported) {
      const unsupported = [
        ...support.unsupportedOperations,
        ...(support.unsupportedOutputFormat
          ? [`format:${input.outputFormat}`]
          : []),
      ];
      throw new UnsupportedOperationError(
        `sharp provider does not support: ${unsupported.join(", ")}`,
        unsupported,
      );
    }
    if (!input.sourceBytes || input.sourceBytes.byteLength === 0) {
      throw new ProviderUnavailableError(
        "sharp transform requires source bytes",
      );
    }

    const { bytes, width, height } = await render(input.sourceBytes, input);

    return {
      providerOperationId: `sharp-${input.assetId}-${input.presetHash}`,
      mimeType: "image/webp",
      width,
      height,
      sizeBytes: bytes.byteLength,
      checksum: await computeSha256Checksum(bytes),
      deliveryUrl: null,
      storageKey: null,
      bytes,
      simulated: false,
    };
  }
}

/**
 * Any failure in here means these bytes cannot be turned into an image:
 * nothing but the bytes and a validated preset goes in, so a retry would
 * fail the same way. Hence one permanent domain error, without Sharp's own
 * message, which can describe internals.
 */
async function render(
  source: Uint8Array,
  input: TransformationInput,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  let format: string | undefined;
  try {
    format = (await sharp(source).metadata()).format;
  } catch {
    throw new InvalidImageContentError(
      "The original is not an image that can be decoded.",
    );
  }
  if (!format || !DECODABLE_FORMATS.has(format)) {
    throw new InvalidImageContentError(
      `The original's content ("${format ?? "unknown"}") cannot be transformed.`,
    );
  }

  // One pipeline per resize: Sharp keeps only the last `resize()` of a pipeline. EXIF
  // orientation is applied first, because the output drops the tag that says how to rotate it.
  const [first, ...rest] = input.operations.filter(
    (operation): operation is ResizeOperation => operation.type === "resize",
  );
  try {
    let pipeline = sharp(source).autoOrient();
    if (first) pipeline = pipeline.resize(toResizeOptions(first));
    for (const operation of rest) {
      const { data, info } = await pipeline
        .timeout({ seconds: TRANSFORM_TIMEOUT_SECONDS })
        .raw()
        .toBuffer({ resolveWithObject: true });
      pipeline = sharp(data, {
        raw: {
          width: info.width,
          height: info.height,
          channels: info.channels,
        },
      }).resize(toResizeOptions(operation));
    }
    const { data, info } = await pipeline
      .timeout({ seconds: TRANSFORM_TIMEOUT_SECONDS })
      .webp(input.quality === null ? {} : { quality: input.quality })
      .toBuffer({ resolveWithObject: true });
    return {
      bytes: new Uint8Array(data),
      width: info.width,
      height: info.height,
    };
  } catch {
    throw new InvalidImageContentError(
      "The original could not be transformed; its image data may be corrupt.",
    );
  }
}
