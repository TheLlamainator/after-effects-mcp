import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { analyzeWav, WavError } from "../build/wav.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ae-mcp-wav-"));
after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const SAMPLE_RATE = 8000;
const DURATION = 2; // seconds
const IMPULSES = [0.5, 1.5]; // seconds

/** Build a WAV file with short loud bursts at IMPULSES and quiet noise elsewhere. */
function makeWav({ bits, float = false, channels = 2, extensible = false, dataSizeOverride }) {
  const frames = SAMPLE_RATE * DURATION;
  const bytesPerSample = bits / 8;
  const data = Buffer.alloc(frames * channels * bytesPerSample);
  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const loud = IMPULSES.some((p) => Math.abs(t - p) < 0.01);
    const value = loud ? 0.9 * (i % 2 ? 1 : -1) : 0.05 * Math.sin(i);
    for (let c = 0; c < channels; c++) {
      const pos = (i * channels + c) * bytesPerSample;
      if (float) {
        bits === 64 ? data.writeDoubleLE(value, pos) : data.writeFloatLE(value, pos);
      } else if (bits === 8) {
        data.writeUInt8(Math.round(128 + value * 127), pos);
      } else if (bits === 16) {
        data.writeInt16LE(Math.round(value * 32767), pos);
      } else if (bits === 24) {
        data.writeIntLE(Math.round(value * 8388607), pos, 3);
      } else {
        data.writeInt32LE(Math.round(value * 2147483647), pos);
      }
    }
  }

  const formatCode = float ? 3 : 1;
  const fmt = Buffer.alloc(extensible ? 40 : 16);
  fmt.writeUInt16LE(extensible ? 0xfffe : formatCode, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(SAMPLE_RATE, 4);
  fmt.writeUInt32LE(SAMPLE_RATE * channels * bytesPerSample, 8);
  fmt.writeUInt16LE(channels * bytesPerSample, 12);
  fmt.writeUInt16LE(bits, 14);
  if (extensible) {
    fmt.writeUInt16LE(22, 16); // cbSize
    fmt.writeUInt16LE(bits, 18); // valid bits
    fmt.writeUInt32LE(3, 20); // channel mask
    fmt.writeUInt16LE(formatCode, 24); // SubFormat GUID starts with the format code
    Buffer.from("000000001000800000aa00389b71", "hex").copy(fmt, 26);
  }

  const chunk = (id, body, sizeOverride) => {
    const header = Buffer.alloc(8);
    header.write(id, 0, "ascii");
    header.writeUInt32LE(sizeOverride ?? body.length, 4);
    return Buffer.concat([header, body, body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const list = chunk("LIST", Buffer.from("INFOISFT\x05\x00\x00\x00test\x00", "latin1"));
  const body = Buffer.concat([Buffer.from("WAVE"), chunk("fmt ", fmt), list, chunk("data", data, dataSizeOverride)]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function writeTmp(name, buf) {
  const p = path.join(tmpDir, name);
  fs.writeFileSync(p, buf);
  return p;
}

const cases = [
  { name: "pcm8-mono", bits: 8, channels: 1 },
  { name: "pcm16-stereo", bits: 16 },
  { name: "pcm24-stereo", bits: 24 },
  { name: "pcm32-stereo", bits: 32 },
  { name: "float32-stereo", bits: 32, float: true },
  { name: "float64-mono", bits: 64, float: true, channels: 1 },
  { name: "extensible-pcm24", bits: 24, extensible: true },
  { name: "extensible-float32", bits: 32, float: true, extensible: true },
  { name: "streaming-size", bits: 16, dataSizeOverride: 0xffffffff },
];

for (const c of cases) {
  test(`detects the two bursts in ${c.name}`, () => {
    const file = writeTmp(`${c.name}.wav`, makeWav(c));
    const result = analyzeWav(file, { numPoints: 400 });
    assert.equal(result.format.sampleRate, SAMPLE_RATE);
    assert.equal(result.format.bitsPerSample, c.bits);
    assert.equal(result.format.encoding, c.float ? "float" : "pcm");
    assert.ok(Math.abs(result.duration - DURATION) < 0.01, `duration ${result.duration}`);
    assert.equal(result.amplitudes.length, 400);
    assert.ok(Math.max(...result.amplitudes) > 0.85);
    assert.equal(result.peakTimes.length, 2, `peaks ${result.peakTimes}`);
    result.peakTimes.forEach((t, i) => assert.ok(Math.abs(t - IMPULSES[i]) < 0.02, `peak ${t}`));
  });
}

test("threshold and minimum gap are configurable", () => {
  const file = writeTmp("gap.wav", makeWav({ bits: 16 }));
  const merged = analyzeWav(file, { numPoints: 400, minGapSeconds: 1.5 });
  assert.equal(merged.peakTimes.length, 1);
  const quiet = analyzeWav(file, { numPoints: 400, threshold: 0.01, minGapSeconds: 0 });
  assert.ok(quiet.peakTimes.length > 2);
});

test("rejects files that are not WAV", () => {
  const file = writeTmp("not.wav", Buffer.from("ID3 this is an mp3"));
  assert.throws(() => analyzeWav(file), WavError);
});

test("rejects unsupported encodings", () => {
  const buf = makeWav({ bits: 16 });
  buf.writeUInt16LE(0x0055, 20); // MPEG layer 3 format code in the fmt chunk
  const file = writeTmp("mp3.wav", buf);
  assert.throws(() => analyzeWav(file), /Unsupported WAV encoding/);
});
