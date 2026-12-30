import { Buffer } from "node:buffer";
import { decode } from "fast-png";
import jpeg from "jpeg-js";

const MAX_SIDE = 768;
// Claude truncates tool results near 150,000 characters. 90 KB is 120,000 characters in base64.
const MAX_BYTES = 90_000;
// Edge Functions get 2s of CPU time, so skip the preview for unusually large images.
const MAX_PIXELS = 4_000_000;

/** Shrinks a PNG to a small base64 JPEG on a white background, or returns null if it can't. */
export function makePreview(png: Uint8Array): string | null {
  try {
    // Width and height sit at fixed offsets in a PNG header.
    const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
    if (header.getUint32(16) * header.getUint32(20) > MAX_PIXELS) return null;

    const small = shrink(decode(png));
    for (const quality of [80, 55, 30]) {
      const bytes = jpeg.encode(small, quality).data;
      if (bytes.length <= MAX_BYTES) return Buffer.from(bytes).toString("base64");
    }
  } catch (error) {
    console.error("Preview failed", error);
  }
  return null;
}

function shrink({ width, height, data, channels, depth }: ReturnType<typeof decode>) {
  if (depth !== 8 || channels < 3) throw new Error(`Unsupported PNG: ${channels} channels, ${depth}-bit`);
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(outWidth * outHeight * 4);

  for (let y = 0, o = 0; y < outHeight; y++) {
    const top = Math.floor((y * height) / outHeight);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * height) / outHeight));
    for (let x = 0; x < outWidth; x++, o += 4) {
      const left = Math.floor((x * width) / outWidth);
      const right = Math.max(left + 1, Math.floor(((x + 1) * width) / outWidth));
      let r = 0, g = 0, b = 0;
      for (let sy = top; sy < bottom; sy++) {
        for (let sx = left; sx < right; sx++) {
          const i = (sy * width + sx) * channels;
          const alpha = channels === 4 ? data[i + 3] / 255 : 1;
          const white = 255 * (1 - alpha);
          r += data[i] * alpha + white;
          g += data[i + 1] * alpha + white;
          b += data[i + 2] * alpha + white;
        }
      }
      const count = (bottom - top) * (right - left);
      out[o] = r / count;
      out[o + 1] = g / count;
      out[o + 2] = b / count;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outWidth, height: outHeight };
}
