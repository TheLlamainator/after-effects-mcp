import * as fs from "fs";

const WAVE_FORMAT_PCM = 0x0001;
const WAVE_FORMAT_IEEE_FLOAT = 0x0003;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

export interface WavFormat {
  /** "pcm" for integer samples, "float" for IEEE float samples. */
  encoding: "pcm" | "float";
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  /** Byte offset of the first sample. */
  dataOffset: number;
  /** Size of the sample data in bytes. */
  dataSize: number;
}

export interface WavAnalysisOptions {
  /** Number of evenly spaced amplitude points to return. Default 200. */
  numPoints?: number;
  /** A point counts as a peak when it reaches this fraction (0-1) of the loudest point. Default 0.6. */
  threshold?: number;
  /** Minimum time between two detected peaks, in seconds. Default: 3% of the duration. */
  minGapSeconds?: number;
}

export interface WavAnalysis {
  format: WavFormat;
  duration: number;
  amplitudes: number[];
  waveformPoints: Array<{ time: number; amplitude: number }>;
  peakTimes: number[];
  threshold: number;
  minGapSeconds: number;
}

export class WavError extends Error {}

function readBytes(fd: number, position: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  const read = fs.readSync(fd, buf, 0, length, position);
  return read === length ? buf : buf.subarray(0, read);
}

/** Read the format and data chunk location without loading the whole file. */
export function readWavFormat(fd: number, fileSize: number): WavFormat {
  const header = readBytes(fd, 0, 12);
  if (header.length < 12 || header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WAVE") {
    throw new WavError("Not a RIFF/WAVE file. Only .wav files are supported; convert other formats to WAV first.");
  }

  let offset = 12;
  let fmt: Omit<WavFormat, "dataOffset" | "dataSize"> | null = null;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= fileSize) {
    const chunkHeader = readBytes(fd, offset, 8);
    if (chunkHeader.length < 8) {
      break;
    }
    const chunkId = chunkHeader.toString("ascii", 0, 4);
    const chunkSize = chunkHeader.readUInt32LE(4);

    if (chunkId === "fmt ") {
      const body = readBytes(fd, offset + 8, Math.min(chunkSize, 40));
      if (body.length < 16) {
        throw new WavError("The fmt chunk is truncated.");
      }
      let formatTag = body.readUInt16LE(0);
      const channels = body.readUInt16LE(2);
      const sampleRate = body.readUInt32LE(4);
      const bitsPerSample = body.readUInt16LE(14);
      if (formatTag === WAVE_FORMAT_EXTENSIBLE) {
        if (body.length < 26) {
          throw new WavError("WAVE_FORMAT_EXTENSIBLE header is truncated.");
        }
        // The first two bytes of the SubFormat GUID carry the real format code.
        formatTag = body.readUInt16LE(24);
      }
      let encoding: "pcm" | "float";
      if (formatTag === WAVE_FORMAT_PCM) {
        encoding = "pcm";
      } else if (formatTag === WAVE_FORMAT_IEEE_FLOAT) {
        encoding = "float";
      } else {
        throw new WavError(`Unsupported WAV encoding (format code 0x${formatTag.toString(16)}). Use PCM or 32/64-bit float WAV.`);
      }
      const supportedBits = encoding === "pcm" ? [8, 16, 24, 32] : [32, 64];
      if (!supportedBits.includes(bitsPerSample)) {
        throw new WavError(`Unsupported ${encoding} bit depth: ${bitsPerSample}.`);
      }
      if (channels === 0 || sampleRate === 0) {
        throw new WavError("The WAV header reports zero channels or a zero sample rate.");
      }
      fmt = { encoding, channels, sampleRate, bitsPerSample };
    } else if (chunkId === "data") {
      dataOffset = offset + 8;
      // Streaming writers sometimes leave the size as 0 or 0xFFFFFFFF; clamp to the file.
      const available = fileSize - dataOffset;
      dataSize = chunkSize === 0 || chunkSize > available ? available : chunkSize;
      if (fmt) {
        break;
      }
    }

    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (!fmt) {
    throw new WavError("No fmt chunk found.");
  }
  if (dataOffset < 0) {
    throw new WavError("No data chunk found.");
  }
  return { ...fmt, dataOffset, dataSize };
}

type SampleReader = (buf: Buffer, pos: number) => number;

/** Returns a reader giving the absolute sample value normalised to 0..1. */
function sampleReader(format: WavFormat): SampleReader {
  if (format.encoding === "float") {
    return format.bitsPerSample === 64
      ? (buf, pos) => Math.min(1, Math.abs(buf.readDoubleLE(pos)))
      : (buf, pos) => Math.min(1, Math.abs(buf.readFloatLE(pos)));
  }
  switch (format.bitsPerSample) {
    case 8:
      return (buf, pos) => Math.abs(buf.readUInt8(pos) - 128) / 128;
    case 16:
      return (buf, pos) => Math.abs(buf.readInt16LE(pos)) / 32768;
    case 24:
      return (buf, pos) => Math.abs(buf.readIntLE(pos, 3)) / 8388608;
    default:
      return (buf, pos) => Math.abs(buf.readInt32LE(pos)) / 2147483648;
  }
}

export function analyzeWav(filePath: string, options: WavAnalysisOptions = {}): WavAnalysis {
  const numPoints = Math.max(1, Math.floor(options.numPoints ?? 200));
  const thresholdFraction = options.threshold ?? 0.6;

  const fd = fs.openSync(filePath, "r");
  try {
    const fileSize = fs.fstatSync(fd).size;
    const format = readWavFormat(fd, fileSize);
    const bytesPerSample = format.bitsPerSample / 8;
    const frameSize = bytesPerSample * format.channels;
    const totalFrames = Math.floor(format.dataSize / frameSize);
    const duration = totalFrames / format.sampleRate;
    const read = sampleReader(format);

    const amplitudes = new Array<number>(numPoints).fill(0);
    const framesPerPoint = totalFrames / numPoints;

    // Stream the data chunk in blocks of whole frames.
    const framesPerBlock = Math.max(1, Math.floor((1 << 20) / frameSize));
    const block = Buffer.alloc(framesPerBlock * frameSize);
    let frame = 0;
    while (frame < totalFrames) {
      const framesToRead = Math.min(framesPerBlock, totalFrames - frame);
      const bytesRead = fs.readSync(fd, block, 0, framesToRead * frameSize, format.dataOffset + frame * frameSize);
      const framesRead = Math.floor(bytesRead / frameSize);
      if (framesRead === 0) {
        break;
      }
      for (let f = 0; f < framesRead; f++) {
        const point = Math.min(numPoints - 1, Math.floor((frame + f) / framesPerPoint));
        let peak = amplitudes[point];
        const base = f * frameSize;
        for (let c = 0; c < format.channels; c++) {
          const value = read(block, base + c * bytesPerSample);
          if (value > peak) {
            peak = value;
          }
        }
        amplitudes[point] = peak;
      }
      frame += framesRead;
    }

    const waveformPoints = amplitudes.map((amplitude, i) => ({
      time: round((i / numPoints) * duration, 4),
      amplitude: round(amplitude, 4),
    }));

    const minGapSeconds = options.minGapSeconds ?? duration * 0.03;
    const loudest = amplitudes.reduce((max, value) => (value > max ? value : max), 0);
    const threshold = loudest * thresholdFraction;
    const peakTimes: number[] = [];
    let lastPeakTime = -Infinity;

    for (let i = 1; i < amplitudes.length - 1; i++) {
      const time = waveformPoints[i].time;
      if (
        amplitudes[i] > 0 &&
        amplitudes[i] >= threshold &&
        amplitudes[i] >= amplitudes[i - 1] &&
        amplitudes[i] >= amplitudes[i + 1] &&
        time - lastPeakTime >= minGapSeconds
      ) {
        peakTimes.push(round(time, 3));
        lastPeakTime = time;
      }
    }

    return { format, duration, amplitudes, waveformPoints, peakTimes, threshold, minGapSeconds };
  } finally {
    fs.closeSync(fd);
  }
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
