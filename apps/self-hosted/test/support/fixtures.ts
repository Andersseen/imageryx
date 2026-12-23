import { readFileSync } from "node:fs";
import sharp from "sharp";

/** 1200×800 JPEG of four solid quadrants: red, green / blue, orange. */
export const QUADRANTS_JPEG: Buffer = readFileSync(
  new URL("../fixtures/quadrants.jpg", import.meta.url),
);

/** Enough of a JPEG to pass upload validation and metadata inspection, with its pixel data cut off. */
export const TRUNCATED_JPEG: Buffer = QUADRANTS_JPEG.subarray(0, 700);

export type Rgb = [red: number, green: number, blue: number];

/** Decodes an image and reads one pixel, positioned as a fraction of its size. */
export async function pixelAt(
  image: Uint8Array,
  x: number,
  y: number,
): Promise<Rgb> {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const column = Math.floor(x * info.width);
  const row = Math.floor(y * info.height);
  const offset = (row * info.width + column) * info.channels;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

export function isCloseTo(actual: Rgb, expected: Rgb, tolerance = 12): boolean {
  return actual.every(
    (value, index) => Math.abs(value - expected[index]!) <= tolerance,
  );
}
