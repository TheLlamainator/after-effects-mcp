// Minimal image handling without native dependencies: PNG decode/encode, resizing,
// a labelled coordinate grid, contact sheets, and grayscale for tracking.
import * as zlib from "zlib";

/** 8-bit RGBA image. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function decodePng(buffer: Buffer): Rgba {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Not a PNG file.");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const idat: Buffer[] = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === "PLTE") {
      palette = chunk;
    } else if (type === "tRNS") {
      transparency = chunk;
    } else if (type === "IDAT") {
      idat.push(chunk);
    } else if (type === "IEND") {
      break;
    }
  }
  if (interlace !== 0) {
    throw new Error("Interlaced PNGs are not supported.");
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType as 0 | 2 | 3 | 4 | 6];
  if (!channels || (bitDepth !== 8 && bitDepth !== 16 && !(colorType === 3 && bitDepth <= 8))) {
    throw new Error(`Unsupported PNG format (color type ${colorType}, ${bitDepth}-bit).`);
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bitsPerPixel = channels * bitDepth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const pixels = Buffer.alloc(stride * height);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = previous[x];
      const c = x >= bpp ? previous[x - bpp] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[x] = value & 0xff;
    }
    previous = out;
  }

  const data = new Uint8Array(width * height * 4);
  const sample = (row: Buffer, index: number): number =>
    bitDepth === 16 ? row[index * 2] : bitDepth === 8 ? row[index] : (row[(index * bitDepth) >> 3] >> (8 - bitDepth - ((index * bitDepth) & 7))) & ((1 << bitDepth) - 1);
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 3) {
        const i = sample(row, x);
        data[o] = palette ? palette[i * 3] : 0;
        data[o + 1] = palette ? palette[i * 3 + 1] : 0;
        data[o + 2] = palette ? palette[i * 3 + 2] : 0;
        data[o + 3] = transparency && i < transparency.length ? transparency[i] : 255;
      } else if (colorType === 0 || colorType === 4) {
        const g = sample(row, x * channels);
        data[o] = data[o + 1] = data[o + 2] = g;
        data[o + 3] = colorType === 4 ? sample(row, x * channels + 1) : 255;
      } else {
        data[o] = sample(row, x * channels);
        data[o + 1] = sample(row, x * channels + 1);
        data[o + 2] = sample(row, x * channels + 2);
        data[o + 3] = colorType === 6 ? sample(row, x * channels + 3) : 255;
      }
    }
  }
  return { width, height, data };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** Encode as an RGB PNG (alpha flattened onto black) to keep files small. */
export function encodePng(image: Rgba): Buffer {
  const { width, height, data } = image;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = data[i + 3] / 255;
      const o = rowStart + 1 + x * 3;
      raw[o] = Math.round(data[i] * a);
      raw[o + 1] = Math.round(data[i + 1] * a);
      raw[o + 2] = Math.round(data[i + 2] * a);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Area-average downscale (or nearest upscale) to the given width; keeps the aspect ratio. */
export function resizeToWidth(image: Rgba, targetWidth: number): Rgba {
  if (targetWidth >= image.width) {
    return image;
  }
  const scale = image.width / targetWidth;
  const width = Math.max(1, Math.round(targetWidth));
  const height = Math.max(1, Math.round(image.height / scale));
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * scale);
    const y1 = Math.min(image.height, Math.max(y0 + 1, Math.floor((y + 1) * scale)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * scale);
      const x1 = Math.min(image.width, Math.max(x0 + 1, Math.floor((x + 1) * scale)));
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * image.width + sx) * 4;
          r += image.data[i];
          g += image.data[i + 1];
          b += image.data[i + 2];
          a += image.data[i + 3];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  return { width, height, data: out };
}

// 3x5 glyphs for labels: digits and a few symbols.
const GLYPHS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "-": ["000", "000", "111", "000", "000"],
  ".": ["000", "000", "000", "000", "010"],
  s: ["000", "011", "110", "011", "110"],
  c: ["000", "011", "100", "100", "011"],
  x: ["000", "101", "010", "010", "101"],
  f: ["011", "010", "111", "010", "010"],
  r: ["000", "011", "100", "100", "100"],
  "#": ["101", "111", "101", "111", "101"],
  ":": ["000", "010", "000", "010", "000"],
  "/": ["001", "001", "010", "100", "100"],
};

function blend(image: Rgba, x: number, y: number, color: [number, number, number], alpha: number): void {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
  const i = (Math.floor(y) * image.width + Math.floor(x)) * 4;
  image.data[i] = image.data[i] * (1 - alpha) + color[0] * alpha;
  image.data[i + 1] = image.data[i + 1] * (1 - alpha) + color[1] * alpha;
  image.data[i + 2] = image.data[i + 2] * (1 - alpha) + color[2] * alpha;
  image.data[i + 3] = 255;
}

export function drawText(image: Rgba, text: string, x: number, y: number, size = 2, color: [number, number, number] = [255, 255, 0]): void {
  let cx = x;
  for (const ch of text) {
    const glyph = GLYPHS[ch];
    if (glyph) {
      // Dark backing so labels read on any footage.
      for (let gy = -1; gy <= 5; gy++) for (let gx = -1; gx <= 3; gx++) for (let p = 0; p < size * size; p++) {
        blend(image, cx + gx * size + (p % size), y + gy * size + Math.floor(p / size), [0, 0, 0], 0.55);
      }
      for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 3; gx++) if (glyph[gy][gx] === "1") {
        for (let p = 0; p < size * size; p++) blend(image, cx + gx * size + (p % size), y + gy * size + Math.floor(p / size), color, 1);
      }
    }
    cx += 4 * size;
  }
}

/**
 * Draw a grid every `spacing` composition pixels with coordinate labels.
 * `scale` = composition pixels per image pixel.
 */
export function drawGrid(image: Rgba, spacing: number, scale: number): void {
  const step = spacing / scale;
  if (step < 8) return;
  const labelSize = image.width >= 900 ? 2 : 1;
  for (let gx = 0; gx * step < image.width; gx++) {
    const x = Math.round(gx * step);
    const major = gx % 5 === 0;
    for (let y = 0; y < image.height; y++) blend(image, x, y, [0, 255, 255], major ? 0.55 : 0.3);
    if (gx > 0) drawText(image, String(Math.round(gx * spacing)), x + 2, 2, labelSize);
  }
  for (let gy = 0; gy * step < image.height; gy++) {
    const y = Math.round(gy * step);
    const major = gy % 5 === 0;
    for (let x = 0; x < image.width; x++) blend(image, x, y, [0, 255, 255], major ? 0.55 : 0.3);
    if (gy > 0) drawText(image, String(Math.round(gy * spacing)), 2, y + 2, labelSize);
  }
}

/** Mark points (composition coordinates) with small crosses. */
export function drawMarkers(image: Rgba, points: Array<[number, number]>, scale: number, color: [number, number, number] = [255, 0, 255]): void {
  for (const [px, py] of points) {
    const x = px / scale;
    const y = py / scale;
    for (let d = -6; d <= 6; d++) {
      blend(image, x + d, y, color, 1);
      blend(image, x, y + d, color, 1);
    }
  }
}

/** Tile frames into one image, each labelled with its time. */
export function contactSheet(frames: Array<{ image: Rgba; label: string }>, columns: number, gap = 4): Rgba {
  const w = frames[0].image.width;
  const h = frames[0].image.height;
  const rows = Math.ceil(frames.length / columns);
  const width = columns * w + (columns - 1) * gap;
  const height = rows * h + (rows - 1) * gap;
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const sheet: Rgba = { width, height, data };
  frames.forEach((frame, index) => {
    const ox = (index % columns) * (w + gap);
    const oy = Math.floor(index / columns) * (h + gap);
    for (let y = 0; y < Math.min(h, frame.image.height); y++) {
      for (let x = 0; x < Math.min(w, frame.image.width); x++) {
        const si = (y * frame.image.width + x) * 4;
        const di = ((oy + y) * width + ox + x) * 4;
        data[di] = frame.image.data[si];
        data[di + 1] = frame.image.data[si + 1];
        data[di + 2] = frame.image.data[si + 2];
        data[di + 3] = 255;
      }
    }
    drawText(sheet, frame.label, ox + 3, oy + h - 14, 2, [255, 255, 255]);
  });
  return sheet;
}

/** Luma as floats 0-255, for tracking. */
export function toGray(image: Rgba): Float32Array {
  const out = new Float32Array(image.width * image.height);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    out[p] = 0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2];
  }
  return out;
}

/** Outline of a rectangle given in source pixels (scale = source px per image px), with an optional label. */
export function drawRect(image: Rgba, x: number, y: number, w: number, h: number, scale: number, color: [number, number, number] = [0, 255, 0], label?: string): void {
  const x0 = Math.round(x / scale);
  const y0 = Math.round(y / scale);
  const x1 = Math.round((x + w) / scale);
  const y1 = Math.round((y + h) / scale);
  for (let t = 0; t < 2; t++) {
    for (let px = x0; px <= x1; px++) {
      blend(image, px, y0 + t, color, 1);
      blend(image, px, y1 - t, color, 1);
    }
    for (let py = y0; py <= y1; py++) {
      blend(image, x0 + t, py, color, 1);
      blend(image, x1 - t, py, color, 1);
    }
  }
  if (label) drawText(image, label, x0 + 2, Math.max(0, y0 - 14), 2, color);
}
