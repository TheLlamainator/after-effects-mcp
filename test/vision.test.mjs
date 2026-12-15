// Unit tests for the image helpers, the point tracker and the expression presets.
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { test } from "node:test";

const image = await import(new URL("../build/image.js", import.meta.url));
const { trackPoints } = await import(new URL("../build/tracker.js", import.meta.url));
const { EXPRESSION_PRESETS, expressionPreset } = await import(new URL("../build/expressions.js", import.meta.url));

function blank(width, height, value = 0) {
  const data = new Uint8Array(width * height * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

function pixel(img, x, y) {
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

test("PNG encode and decode round trip", () => {
  const img = blank(7, 5);
  img.data.set([10, 20, 30, 255], (2 * 7 + 3) * 4);
  const back = image.decodePng(image.encodePng(img));
  assert.equal(back.width, 7);
  assert.equal(back.height, 5);
  assert.deepEqual(pixel(back, 3, 2), [10, 20, 30]);
});

test("decodes 16-bit and palette PNGs", () => {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = (depth, type) => {
    const b = Buffer.alloc(13);
    b.writeUInt32BE(1, 0);
    b.writeUInt32BE(1, 4);
    b[8] = depth;
    b[9] = type;
    return chunk("IHDR", b);
  };
  const rgb16 = Buffer.concat([sig, ihdr(16, 2), chunk("IDAT", zlib.deflateSync(Buffer.from([0, 0xff, 0xff, 0x80, 0x00, 0x00, 0x00]))), chunk("IEND", Buffer.alloc(0))]);
  assert.deepEqual(pixel(image.decodePng(rgb16), 0, 0), [255, 128, 0]);
  const pal = Buffer.concat([sig, ihdr(8, 3), chunk("PLTE", Buffer.from([1, 2, 3, 40, 50, 60])), chunk("IDAT", zlib.deflateSync(Buffer.from([0, 1]))), chunk("IEND", Buffer.alloc(0))]);
  assert.deepEqual(pixel(image.decodePng(pal), 0, 0), [40, 50, 60]);
});

test("resize keeps the aspect ratio and averages", () => {
  const img = blank(100, 50, 200);
  const small = image.resizeToWidth(img, 25);
  assert.equal(small.width, 25);
  assert.equal(small.height, 13);
  assert.deepEqual(pixel(small, 10, 5), [200, 200, 200]);
});

test("grid, markers and contact sheet draw without throwing", () => {
  const img = blank(200, 100);
  image.drawGrid(img, 50, 1);
  image.drawMarkers(img, [[100, 50]], 1);
  assert.notDeepEqual(pixel(img, 100, 50), [0, 0, 0]);
  const sheet = image.contactSheet([{ image: img, label: "0s" }, { image: img, label: "1s" }, { image: img, label: "2s" }], 2);
  assert.ok(sheet.width >= 400 && sheet.height >= 200);
});

test("tracker follows a moving textured square", () => {
  const frames = [];
  for (let f = 0; f < 20; f++) {
    const width = 160;
    const height = 120;
    const data = new Float32Array(width * height).fill(0.1);
    const cx = 50 + 3.5 * f;
    const cy = 60 - 1.25 * f;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
          data[y * width + x] = (Math.floor((dx + 12) / 4) + Math.floor((dy + 12) / 4)) % 2 ? 0.9 : 0.4;
        }
      }
    }
    frames.push({ width, height, data });
  }
  const [track] = trackPoints(frames, [[50, 60]], { patchRadius: 10, searchRadius: 12 });
  const last = track[track.length - 1];
  assert.ok(Math.abs(last.x - (50 + 3.5 * 19)) < 1, `x ${last.x}`);
  assert.ok(Math.abs(last.y - (60 - 1.25 * 19)) < 1, `y ${last.y}`);
  assert.ok(track.every((s) => !s.lost));
});

test("every expression preset produces source", () => {
  const params = { layer: "Target", source: "Other", path: "Transform/Rotation", end: 100 };
  for (const preset of EXPRESSION_PRESETS) {
    const source = expressionPreset(preset, params);
    assert.equal(typeof source, "string");
    assert.ok(source.length > 0, preset);
  }
  assert.equal(expressionPreset("loop", { direction: "in", type: "pingpong" }), 'loopIn("pingpong")');
  assert.throws(() => expressionPreset("lookAt", {}), /needs layer/);
});
