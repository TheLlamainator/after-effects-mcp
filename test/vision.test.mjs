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

const media = await import(new URL("../build/media.js", import.meta.url));

test("SRT and VTT parse, and SRT round-trips", () => {
  const srt = "1\n00:00:01,500 --> 00:00:03,000\nHello <i>there</i>\n\n2\n00:01:02,000 --> 00:01:04,250\nSecond\nline\n";
  const cues = media.parseSubtitles(srt);
  assert.deepEqual(cues, [
    { start: 1.5, end: 3, text: "Hello there" },
    { start: 62, end: 64.25, text: "Second\nline" },
  ]);
  assert.deepEqual(media.parseSubtitles(media.formatSrt(cues)), cues);
  const vtt = media.parseSubtitles("WEBVTT\n\n00:01.000 --> 00:02.500 align:start\nHi\n");
  assert.deepEqual(vtt, [{ start: 1, end: 2.5, text: "Hi" }]);
});

test("cues are built from word timings within the line budget", () => {
  const words = "This is a fairly long sentence that should be split into readable captions. Then a second one."
    .split(" ")
    .map((w, i) => [i * 0.3, i * 0.3 + 0.25, " " + w, 0.9]);
  const cues = media.buildCues([{ start: 0, end: 6, text: "", words }], { maxCharsPerLine: 20, maxLines: 2 });
  assert.ok(cues.length >= 3);
  for (const c of cues) {
    const lines = c.text.split("\n");
    assert.ok(lines.length <= 2 && lines.every((l) => l.length <= 20), JSON.stringify(c));
    assert.ok(c.end > c.start);
  }
  assert.ok(cues.some((c) => c.text.endsWith("captions.")), "breaks at the sentence end");
  const single = media.buildCues([{ start: 0, end: 1, text: "", words: words.slice(0, 4) }], { wordsPerCue: 1 });
  assert.equal(single.length, 4);
});

const video = await import(new URL("../build/video.js", import.meta.url));

test("boundary detection finds cuts, fades through black and dissolves", () => {
  const fps = 30;
  const hist = (v) => {
    const h = new Float32Array(48);
    h[Math.min(15, Math.floor(v * 16))] = 1;
    h[16 + Math.min(15, Math.floor(v * 16))] = 1;
    h[32 + Math.min(15, Math.floor(v * 16))] = 1;
    return h;
  };
  const mixHist = (a, b, t) => {
    const ha = hist(a);
    const hb = hist(b);
    return ha.map((x, i) => x * (1 - t) + hb[i] * t);
  };
  const hists = [];
  const luma = [];
  // 0-59 grey 0.3, cut at 60 to 0.8, 60-119; fade out 120-124, black 125-129, fade in 130-134 to 0.5 until 179;
  // dissolve 180-195 to 0.1 until 240.
  for (let i = 0; i < 240; i++) {
    let h;
    let l;
    if (i < 60) [h, l] = [hist(0.3), 0.3];
    else if (i < 120) [h, l] = [hist(0.8), 0.8];
    else if (i < 125) [h, l] = [hist(0.8 * (1 - (i - 119) / 6)), 0.8 * (1 - (i - 119) / 6)];
    else if (i < 130) [h, l] = [hist(0), 0];
    else if (i < 135) [h, l] = [hist(0.5 * ((i - 129) / 5)), 0.5 * ((i - 129) / 5)];
    else if (i < 180) [h, l] = [hist(0.5), 0.5];
    else if (i < 196) [h, l] = [mixHist(0.5, 0.1, (i - 179) / 16), 0.5 - 0.4 * ((i - 179) / 16)];
    else [h, l] = [hist(0.1), 0.1];
    hists.push(h);
    luma.push(l);
  }
  const hd = hists.map((h, i) => (i ? video.histDistance(hists[i - 1], h) : 0));
  const pd = luma.map((l, i) => (i ? Math.abs(l - luma[i - 1]) * 0.3 : 0));
  const found = video.detectBoundaries(hd, pd, luma, hists, fps);
  const types = found.map((b) => `${b.type}@${b.frame}`);
  assert.ok(found.some((b) => b.type === "cut" && b.frame === 60), types.join(" "));
  assert.ok(found.some((b) => b.type === "fade" && b.frame === 130), types.join(" "));
  assert.ok(found.some((b) => b.type === "dissolve" && b.frame > 180 && b.frame < 196), types.join(" "));
  assert.equal(found.length, 3, types.join(" "));
});

test("global motion measures a shift and ignores a still frame", () => {
  const w = 96;
  const h = 54;
  const texture = (x, y) => 0.5 + 0.25 * Math.sin(x * 0.7) * Math.cos(y * 0.45) + 0.2 * Math.sin((x + 2 * y) * 0.21);
  const a = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      a[y * w + x] = texture(x, y);
      b[y * w + x] = texture(x - 3, y + 2);
    }
  }
  const m = video.globalMotion(a, b, w, h);
  assert.ok(Math.abs(m.dx - 3) < 0.3 && Math.abs(m.dy + 2) < 0.3, JSON.stringify(m));
  const still = video.globalMotion(a, a, w, h);
  assert.deepEqual([still.dx, still.dy], [0, 0]);
});

test("ease labels and palette", () => {
  assert.equal(video.easeLabel([0.01, 0.01, 0.02]), "none");
  assert.equal(video.easeLabel([0.1, 0.3, 0.1]), "ease in-out");
  assert.equal(video.easeLabel([0.05, 0.1, 0.2]), "accelerating");
  assert.equal(video.easeLabel([0.3, 0.2, 0.1]), "decelerating");
  assert.equal(video.easeLabel([0.2, 0.2, 0.21]), "constant");
  const px = new Uint8Array(300);
  for (let i = 0; i < 100; i++) px.set(i < 70 ? [250, 0, 0] : [0, 0, 250], i * 3);
  assert.deepEqual(video.palette(px, 2), ["#fa0000", "#0000fa"]);
});

const footage = await import(new URL("../build/footage.js", import.meta.url));

test("footage search ranks by picture, dialogue and filters", () => {
  const shot = (n, extra) => ({ id: `a.mp4#${n}`, file: "a.mp4", n, start: n, end: n + 2, camera: "static", ease: "none", motion: 0, activity: 0, luma: 0.5, sat: 0.5, warmth: 0, colors: [], faces: 0, faceSize: 0, sharp: 100, rows: [n - 1, n], ...extra });
  const index = {
    version: footage.INDEX_VERSION,
    model: "m",
    root: "/x",
    files: {
      "a.mp4": {
        file: "a.mp4", size: 1, mtimeMs: 1, duration: 10, width: 640, height: 360, fps: 30, hasAudio: true, transcribed: true, dim: 2,
        shots: [
          shot(1, { faces: 1, faceSize: 0.4, speech: "I will never go back there" }),
          shot(2, { camera: "pan right", luma: 0.1 }),
          shot(3, { end: 3.5, speech: "going home now" }),
        ],
      },
    },
  };
  const vectors = () => new Float32Array([1, 0, 0, 1, 0.7, 0.7]);
  const byPicture = footage.rankShots(index, vectors, { query: [0, 1] });
  assert.equal(byPicture[0].shot.n, 2);
  const byWords = footage.rankShots(index, vectors, { dialogue: "never go back" });
  assert.equal(byWords[0].shot.n, 1);
  assert.equal(byWords.length, 1, "dialogue-only search drops shots without the words");
  assert.deepEqual(footage.rankShots(index, vectors, { query: [0, 1], filters: { shotType: "closeup" } }).map((r) => r.shot.n), [1]);
  assert.deepEqual(footage.rankShots(index, vectors, { query: [0, 1], filters: { brightness: "dark" } }).map((r) => r.shot.n), [2]);
  assert.deepEqual(footage.rankShots(index, vectors, { query: [0, 1], filters: { minDuration: 1, maxDuration: 1 } }), []);
  assert.deepEqual(footage.rankShots(index, vectors, { query: [0, 1], filters: { exclude: ["a.mp4#2"], camera: "static" } }).map((r) => r.shot.n), [3, 1]);
  assert.equal(footage.shotType({ faces: 1, faceSize: 0.15 }), "medium");
  assert.equal(footage.shotType({ faces: 0, faceSize: 0 }), "wide");
});
