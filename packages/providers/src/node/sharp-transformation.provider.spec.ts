import type { ImageOperation } from "@imageryx/contracts";
import {
  computeSha256Checksum,
  InvalidImageContentError,
  UnsupportedOperationError,
} from "@imageryx/image-core";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { createTransformationProvider } from "./index";

const provider = createTransformationProvider("sharp");

function transform(
  sourceBytes: Uint8Array,
  operations: ImageOperation[],
  overrides: { quality?: number | null; outputFormat?: "webp" | "jpeg" } = {},
) {
  return provider.transform({
    assetId: "asset-1",
    assetSlug: "asset-1",
    sourceWidth: null,
    sourceHeight: null,
    sourceMimeType: "image/png",
    sourceBytes,
    operations,
    outputFormat: overrides.outputFormat ?? "webp",
    quality: overrides.quality ?? null,
    presetHash: "hash",
  });
}

const resize = (
  fit: "cover" | "contain" | "scale-down" | "crop" | "pad",
  width?: number,
  height?: number,
  extra: object = {},
): ImageOperation =>
  ({ type: "resize", fit, width, height, ...extra }) as ImageOperation;

/** Left half red, right half blue. */
async function twoTone(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#f00" } })
    .composite([
      {
        input: {
          create: {
            width: width / 2,
            height,
            channels: 3,
            background: "#00f",
          },
        },
        left: width / 2,
        top: 0,
      },
    ])
    .png()
    .toBuffer();
}

async function centerPixel(bytes: Uint8Array): Promise<number[]> {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const offset =
    (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
  return [...data.subarray(offset, offset + 4)];
}

describe("SharpTransformationProvider", () => {
  let source: Buffer;
  beforeAll(async () => {
    source = await twoTone(400, 200);
  });

  it("produces a real WebP whose reported facts match its bytes", async () => {
    const result = await transform(source, [resize("cover", 100, 100)]);
    expect(result).toMatchObject({
      mimeType: "image/webp",
      width: 100,
      height: 100,
      simulated: false,
    });
    const metadata = await sharp(result.bytes!).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 100, height: 100 });
    expect(result.sizeBytes).toBe(result.bytes!.byteLength);
    expect(result.checksum).toBe(await computeSha256Checksum(result.bytes!));
  });

  it.each([
    ["cover", 100, 100, 100, 100],
    ["contain", 100, 100, 100, 50],
    ["contain", 800, 800, 800, 400],
    ["scale-down", 800, 800, 400, 200],
    ["scale-down", 100, undefined, 100, 50],
    ["pad", 100, 100, 100, 100],
  ] as const)(
    "fits 400x200 with %s into %sx%s as %sx%s",
    async (fit, width, height, expectedWidth, expectedHeight) => {
      const result = await transform(source, [resize(fit, width, height)]);
      expect([result.width, result.height]).toEqual([
        expectedWidth,
        expectedHeight,
      ]);
    },
  );

  it("does not enlarge when told not to", async () => {
    const result = await transform(source, [
      resize("cover", 1000, 1000, { withoutEnlargement: true }),
    ]);
    expect(result.width).toBeLessThanOrEqual(400);
    expect(result.height).toBeLessThanOrEqual(200);
  });

  it("crops around the requested position", async () => {
    const left = await transform(source, [
      resize("cover", 50, 100, { position: "left" }),
    ]);
    const right = await transform(source, [
      resize("cover", 50, 100, { position: "right" }),
    ]);
    const [leftRed, , leftBlue] = await centerPixel(left.bytes!);
    const [rightRed, , rightBlue] = await centerPixel(right.bytes!);
    expect(leftRed).toBeGreaterThan(200);
    expect(leftBlue).toBeLessThan(50);
    expect(rightRed).toBeLessThan(50);
    expect(rightBlue).toBeGreaterThan(200);
  });

  it("pads with transparency", async () => {
    const { bytes } = await transform(source, [resize("pad", 100, 100)]);
    const { data } = await sharp(bytes!)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });

  it("applies every resize in order", async () => {
    const result = await transform(source, [
      resize("cover", 200, 200),
      resize("contain", 50, undefined),
    ]);
    expect([result.width, result.height]).toEqual([50, 50]);
  });

  it("applies EXIF orientation before resizing", async () => {
    const sideways = await sharp(source)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const result = await transform(sideways, [resize("contain", 100, 100)]);
    expect([result.width, result.height]).toEqual([50, 100]);
  });

  it("honors quality", async () => {
    const noisy = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 3,
        background: "#888",
        noise: { type: "gaussian", mean: 128, sigma: 40 },
      },
    })
      .png()
      .toBuffer();
    const low = await transform(noisy, [], { quality: 10 });
    const high = await transform(noisy, [], { quality: 95 });
    expect(low.sizeBytes!).toBeLessThan(high.sizeBytes! / 2);
  });

  it("rejects bytes that are not an image", async () => {
    await expect(
      transform(new TextEncoder().encode("nope"), []),
    ).rejects.toThrow(InvalidImageContentError);
  });

  it("rejects an image whose pixel data is cut off", async () => {
    const whole = await sharp(source).jpeg().toBuffer();
    await expect(
      transform(whole.subarray(0, whole.length - 300), []),
    ).rejects.toThrow(InvalidImageContentError);
  });

  it("refuses to rasterize SVG, whatever the asset claims to be", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    await expect(transform(new TextEncoder().encode(svg), [])).rejects.toThrow(
      InvalidImageContentError,
    );
  });

  it("refuses operations and formats it does not implement", async () => {
    await expect(
      transform(source, [{ type: "blur", value: 5 }]),
    ).rejects.toThrow(UnsupportedOperationError);
    await expect(
      transform(source, [], { outputFormat: "jpeg" }),
    ).rejects.toThrow(UnsupportedOperationError);
  });
});
