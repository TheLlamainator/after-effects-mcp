// Edit analysis of a video without sending frames to the model: cuts and transitions, shot lengths,
// camera motion, look (brightness, colour, palette) and thumbnails for one contact sheet.
// Frames are decoded small by ffmpeg and analysed as they stream in, so memory stays low.
import { spawn } from "child_process";
import { type Rgba, contactSheet } from "./image.js";
import { MediaError, ffmpegPath, ffprobePath, run } from "./media.js";

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  hasVideo: boolean;
  /** Display aspect ratio (after rotation and pixel aspect). */
  aspect: number;
}

function ratio(s: string | undefined): number {
  if (!s) return 0;
  const [a, b] = s.split("/").map(Number);
  return b ? a / b : a;
}

export async function videoInfo(file: string): Promise<VideoInfo> {
  const out = JSON.parse(await run(ffprobePath(), ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], 60_000));
  const streams: Array<Record<string, any>> = out.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const hasAudio = streams.some((s) => s.codec_type === "audio");
  const duration = Number(out.format?.duration ?? v?.duration ?? 0);
  if (!v) return { duration, width: 0, height: 0, fps: 0, hasAudio, hasVideo: false, aspect: 1 };
  let width = Number(v.width);
  let height = Number(v.height);
  const rotation = Number(v.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0);
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  const sar = ratio(v.sample_aspect_ratio) || 1;
  const fps = ratio(v.avg_frame_rate) || ratio(v.r_frame_rate) || 25;
  return { duration, width, height, fps: Math.round(fps * 1000) / 1000, hasAudio, hasVideo: true, aspect: (width * sar) / height };
}

/** Streams frames as RGB24 at a fixed rate and size; onFrame gets each frame and its index. */
export function decodeFrames(
  file: string,
  opts: { fps: number; width: number; height: number; start?: number; duration?: number; select?: number[] },
  onFrame: (rgb: Uint8Array, index: number) => void,
): Promise<number> {
  const filters = opts.fps > 0 ? [`fps=${opts.fps}`] : [];
  if (opts.select) filters.push(`select='${opts.select.map((n) => `eq(n\\,${n})`).join("+")}'`);
  filters.push(`scale=${opts.width}:${opts.height}:flags=area`, "format=rgb24");
  const args = ["-v", "error", "-nostdin"];
  if (opts.start) args.push("-ss", String(opts.start));
  args.push("-i", file);
  if (opts.duration) args.push("-t", String(opts.duration));
  args.push("-an", "-sn", "-vf", filters.join(","), "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1");
  const frameBytes = opts.width * opts.height * 3;
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), args, { windowsHide: true });
    let pending: Buffer = Buffer.alloc(0);
    let index = 0;
    let stderr = "";
    let failed = false;
    child.stdout.on("data", (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= frameBytes && !failed) {
        try {
          onFrame(new Uint8Array(pending.buffer, pending.byteOffset, frameBytes).slice(), index++);
        } catch (error) {
          failed = true;
          child.kill();
          reject(error);
        }
        pending = pending.subarray(frameBytes);
      }
    });
    child.stderr.on("data", (c) => (stderr = (stderr + c).slice(-2000)));
    child.on("error", (e) => reject(new MediaError((e as NodeJS.ErrnoException).code === "ENOENT" ? "ffmpeg was not found. Install ffmpeg and put it on PATH, or set AE_MCP_FFMPEG." : e.message)));
    child.on("close", (code) => {
      if (failed) return;
      if (code !== 0 && index === 0) reject(new MediaError(`ffmpeg could not decode the video: ${stderr.trim().split("\n").pop()}`));
      else resolve(index);
    });
  });
}

/** JPEG through ffmpeg: far smaller than PNG for photographic contact sheets. */
export function encodeJpeg(image: Rgba, quality = 5): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${image.width}x${image.height}`, "-i", "pipe:0", "-frames:v", "1", "-q:v", String(quality), "-f", "mjpeg", "pipe:1"], { windowsHide: true });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (c) => chunks.push(c));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new MediaError("JPEG encoding failed."))));
    child.stdin.end(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength));
  });
}

// ---------------------------------------------------------------------------
// Per-frame features
// ---------------------------------------------------------------------------

const AW = 128; // analysis width
const TW = 32; // tiny thumbnail width for palette/look
const BINS = 16;

interface FrameFeatures {
  hist: Float32Array; // 3 x BINS, each channel sums to 1
  luma: number;
  sat: number;
  r: number;
  g: number;
  b: number;
  tiny: Uint8Array; // TW x th RGB
  gray: Float32Array; // AW x ah
}

export function features(rgb: Uint8Array, w: number, h: number, th: number): FrameFeatures {
  const hist = new Float32Array(3 * BINS);
  const gray = new Float32Array(w * h);
  let luma = 0;
  let sat = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  const n = w * h;
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    const R = rgb[p];
    const G = rgb[p + 1];
    const B = rgb[p + 2];
    hist[R >> 4]++;
    hist[BINS + (G >> 4)]++;
    hist[2 * BINS + (B >> 4)]++;
    const y = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255;
    gray[i] = y;
    luma += y;
    const mx = Math.max(R, G, B);
    const mn = Math.min(R, G, B);
    sat += mx ? (mx - mn) / mx : 0;
    r += R;
    g += G;
    b += B;
  }
  for (let i = 0; i < hist.length; i++) hist[i] /= n;
  const tiny = new Uint8Array(TW * th * 3);
  const sx = w / TW;
  const sy = h / th;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < TW; x++) {
      const src = (Math.floor((y + 0.5) * sy) * w + Math.floor((x + 0.5) * sx)) * 3;
      tiny.set(rgb.subarray(src, src + 3), (y * TW + x) * 3);
    }
  }
  return { hist, luma: luma / n, sat: sat / n, r: r / n / 255, g: g / n / 255, b: b / n / 255, tiny, gray };
}

export function histDistance(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / 6; // 0..1 (three channels, L1 up to 2 each)
}

export function grayDiff(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i += 2) d += Math.abs(a[i] - b[i]);
  return (d * 2) / a.length;
}

/** Global motion between two gray frames: shift (px) and zoom factor, by sampled SAD search with sub-pixel refinement. */
export function globalMotion(a: Float32Array, b: Float32Array, w: number, h: number, range = 6): { dx: number; dy: number; zoom: number; error: number } {
  const margin = range + 2;
  const cx = w / 2;
  const cy = h / 2;
  const sad = (dx: number, dy: number, s: number) => {
    let total = 0;
    let count = 0;
    for (let y = margin; y < h - margin; y += 2) {
      for (let x = margin; x < w - margin; x += 2) {
        // b(x) ≈ a(c + (x - c)/s - d)
        const ax = Math.round(cx + (x - cx) / s - dx);
        const ay = Math.round(cy + (y - cy) / s - dy);
        if (ax < 0 || ay < 0 || ax >= w || ay >= h) continue;
        total += Math.abs(b[y * w + x] - a[ay * w + ax]);
        count++;
      }
    }
    return count ? total / count : Infinity;
  };
  const still = sad(0, 0, 1);
  let best = { dx: 0, dy: 0, e: still };
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      const e = sad(dx, dy, 1);
      if (e < best.e) best = { dx, dy, e };
    }
  }
  const refine = (m: number, l: number, r: number) => {
    const den = l - 2 * m + r;
    return den > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den)) : 0;
  };
  const fx = refine(best.e, sad(best.dx - 1, best.dy, 1), sad(best.dx + 1, best.dy, 1));
  const fy = refine(best.e, sad(best.dx, best.dy - 1, 1), sad(best.dx, best.dy + 1, 1));
  const zs = 1.03;
  const zIn = sad(best.dx, best.dy, zs);
  const zOut = sad(best.dx, best.dy, 1 / zs);
  const fz = refine(best.e, zOut, zIn);
  // Only trust a move that explains the change clearly better than standing still (things moving inside a locked-off shot are not camera motion).
  const moved = best.e < still * 0.85;
  const zoomed = Math.min(zIn, zOut) < best.e * 0.97 || Math.abs(fz) > 0.05;
  return {
    dx: moved ? best.dx + fx : 0,
    dy: moved ? best.dy + fy : 0,
    zoom: zoomed ? Math.exp(fz * Math.log(zs)) : 1,
    error: best.e,
  };
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

export type Transition = "start" | "cut" | "dissolve" | "fade" | "flash";

export interface Shot {
  index: number;
  start: number;
  end: number;
  duration: number;
  transitionIn: Transition;
  /** Camera: static, pan left/right, tilt up/down, zoom in/out, handheld, or combinations. */
  camera: string;
  /** Mean speed of the frame content, widths per second. */
  motion: number;
  /** How the camera speed changes through the shot: constant, accelerating, decelerating, ease in-out, or none. */
  ease: string;
  /** Average speed per third of the shot (widths/s, zoom counted at half weight), for matching animation curves. */
  speedCurve: number[];
  /** Frame-to-frame change after camera motion (subject movement), 0..1. */
  activity: number;
  luma: number;
  saturation: number;
  /** Positive = warm (red over blue), negative = cool. */
  warmth: number;
  palette: string[];
  midFrame: number;
  black?: boolean;
}

export interface VideoAnalysis {
  file: string;
  info: VideoInfo;
  analysedFps: number;
  frames: number;
  shots: Shot[];
  look: {
    luma: number;
    contrast: number;
    saturation: number;
    warmth: number;
    shadows: string;
    midtones: string;
    highlights: string;
    palette: string[];
    letterbox?: number;
  };
}

function hex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Dominant colours by a few rounds of k-means on RGB pixels. */
export function palette(pixels: Uint8Array, k = 4): string[] {
  const n = pixels.length / 3;
  if (n === 0) return [];
  const centers: number[][] = [];
  for (let i = 0; i < k; i++) {
    const p = Math.floor(((i + 0.5) / k) * n) * 3;
    centers.push([pixels[p], pixels[p + 1], pixels[p + 2]]);
  }
  const counts = new Array(k).fill(0);
  for (let iter = 0; iter < 8; iter++) {
    const sums = centers.map(() => [0, 0, 0]);
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      const p = i * 3;
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = (pixels[p] - centers[c][0]) ** 2 + (pixels[p + 1] - centers[c][1]) ** 2 + (pixels[p + 2] - centers[c][2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      sums[best][0] += pixels[p];
      sums[best][1] += pixels[p + 1];
      sums[best][2] += pixels[p + 2];
      counts[best]++;
    }
    for (let c = 0; c < k; c++) if (counts[c]) centers[c] = sums[c].map((s) => s / counts[c]);
  }
  return centers
    .map((c, i) => ({ c, n: counts[i] }))
    .filter((e) => e.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((e) => hex(e.c[0], e.c[1], e.c[2]));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function round(v: number, d = 3): number {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

export interface AnalyseOptions {
  start?: number;
  duration?: number;
  /** Frames per second to analyse (default: source rate up to 30). */
  fps?: number;
  /** Cut sensitivity 0..1 (default 0.5); higher finds more cuts. */
  sensitivity?: number;
  minShot?: number;
}

/** Finds shot boundaries from per-frame scores. Exported for tests. */
export function detectBoundaries(
  hd: number[],
  pd: number[],
  luma: number[],
  hists: Float32Array[],
  fps: number,
  sensitivity = 0.5,
  minShot = 0.2,
): Array<{ frame: number; type: Transition }> {
  const n = hd.length;
  const score = hd.map((h, i) => 0.5 * h + 0.5 * Math.min(1, pd[i] * 2.5));
  const threshold = 0.42 - 0.3 * sensitivity;
  const win = Math.max(3, Math.round(fps / 2));
  const minFrames = Math.max(1, Math.round(minShot * fps));
  const out: Array<{ frame: number; type: Transition }> = [];
  const black = luma.map((l) => l < 0.04);
  let last = -minFrames;
  for (let i = 1; i < n; i++) {
    if (score[i] < threshold || i - last < minFrames) continue;
    const local: number[] = [];
    for (let j = Math.max(1, i - win); j <= Math.min(n - 1, i + win); j++) if (j !== i) local.push(score[j]);
    if (score[i] < 2.5 * median(local) && score[i] < 0.7) continue;
    // Flash: a short bright spike after which the picture returns to what it was.
    if (luma[i] > Math.max(0.8, luma[i - 1] + 0.3)) {
      let k = i;
      while (k < n && k - i < 4 && luma[k] > luma[i - 1] + 0.2) k++;
      if (k < n && k - i < 4) {
        const same = histDistance(hists[i - 1], hists[k]) < threshold * 0.8;
        if (same) {
          i = k;
          continue;
        }
        out.push({ frame: k, type: "flash" });
        last = k;
        i = k;
        continue;
      }
    }
    // Fade through black: the picture reaches black shortly after; the next shot starts when it comes back.
    let b = i - 1;
    while (b < Math.min(n - 1, i + Math.round(fps / 2)) && !black[b]) b++;
    if (black[b]) {
      while (b < n - 1 && black[b]) b++;
      out.push({ frame: b, type: "fade" });
      // Skip the fade-in ramp.
      let r = b;
      while (r < Math.min(n - 1, b + fps) && luma[r + 1] > luma[r] + 0.005) r++;
      last = b;
      i = Math.max(i, r);
      continue;
    }
    out.push({ frame: i, type: "cut" });
    last = i;
  }
  // Dissolves: a steady change over half a second with no single big jump, where the middle frame is a mix of both ends.
  const k = Math.max(2, Math.round(fps / 4));
  for (let i = k; i + k < n; i++) {
    const nearCut = out.some((c) => Math.abs(c.frame - i) <= 2 * k);
    if (nearCut) continue;
    const across = histDistance(hists[i - k], hists[i + k]);
    if (across < threshold * 1.4) continue;
    let maxStep = 0;
    for (let j = i - k + 1; j <= i + k; j++) maxStep = Math.max(maxStep, score[j]);
    if (maxStep >= threshold) continue;
    // Colours drift steadily while pixels barely move: a blend, not a pan or fast action.
    let hdSum = 0;
    let pdSum = 0;
    for (let j = i - k + 1; j <= i + k; j++) {
      hdSum += hd[j];
      pdSum += pd[j];
    }
    if (pdSum / (2 * k) > 0.06 || hdSum / (2 * k) < 0.04) continue;
    let peak = true;
    for (let j = i - 2; j <= i + 2; j++) if (j !== i && j - k >= 0 && j + k < n && histDistance(hists[j - k], hists[j + k]) > across) peak = false;
    if (!peak) continue;
    out.push({ frame: i, type: "dissolve" });
    i += 2 * k;
  }
  out.sort((a, b) => a.frame - b.frame);
  // Black runs between shots are fades: start the next shot when the picture returns.
  return out.map((c) => {
    if (c.type !== "fade") return c;
    let f = c.frame;
    while (f < n - 1 && black[f]) f++;
    return { frame: f, type: "fade" as Transition };
  });
}

/** Speed change through a shot from its average speed per third. Exported for tests. */
export function easeLabel([s1, s2, s3]: number[]): string {
  const top = Math.max(s1, s2, s3);
  if (top < 0.04) return "none";
  if (s2 > 1.3 * Math.max(s1, s3)) return "ease in-out";
  if (s3 > 1.5 * s1 && s3 >= s2) return "accelerating";
  if (s1 > 1.5 * s3 && s1 >= s2) return "decelerating";
  return "constant";
}

function cameraLabel(vx: number, vy: number, zoomRate: number, jitter: number): string {
  const parts: string[] = [];
  const move = 0.04;
  if (Math.abs(zoomRate) > 0.03) parts.push(zoomRate > 0 ? "zoom in" : "zoom out");
  // Content moving left means the camera pans right.
  if (Math.abs(vx) > move && Math.abs(vx) >= Math.abs(vy) * 0.7) parts.push(vx < 0 ? "pan right" : "pan left");
  if (Math.abs(vy) > move && Math.abs(vy) >= Math.abs(vx) * 0.7) parts.push(vy < 0 ? "tilt down" : "tilt up");
  if (jitter > 0.06) parts.push("handheld");
  return parts.length ? parts.join(" + ") : "static";
}

export async function analyseVideo(file: string, opts: AnalyseOptions = {}, onProgress?: (done: number, total: number) => void): Promise<VideoAnalysis> {
  const info = await videoInfo(file);
  if (!info.hasVideo) throw new MediaError("The file has no video stream.");
  const fps = Math.min(opts.fps ?? 30, info.fps || 30);
  const ah = Math.max(8, Math.round(AW / info.aspect / 2) * 2);
  const th = Math.max(4, Math.round(TW / info.aspect));
  const start = opts.start ?? 0;
  const span = opts.duration ?? Math.max(0, info.duration - start);
  const total = Math.max(1, Math.round(span * fps));

  const hd: number[] = [];
  const pd: number[] = [];
  const luma: number[] = [];
  const sat: number[] = [];
  const warm: number[] = [];
  const hists: Float32Array[] = [];
  const tinies: Uint8Array[] = [];
  const motion: Array<{ frame: number; dx: number; dy: number; zoom: number } | null> = [];
  const residual: number[] = [];
  const rowMax = new Float32Array(ah);
  const step = Math.max(1, Math.round(fps / 10));
  const grays: Float32Array[] = [];
  let prev: FrameFeatures | null = null;

  await decodeFrames(file, { fps, width: AW, height: ah, start: opts.start, duration: opts.duration }, (rgb, i) => {
    const f = features(rgb, AW, ah, th);
    hd.push(prev ? histDistance(prev.hist, f.hist) : 0);
    pd.push(prev ? grayDiff(prev.gray, f.gray) : 0);
    luma.push(f.luma);
    sat.push(f.sat);
    warm.push(f.r - f.b);
    hists.push(f.hist);
    tinies.push(f.tiny);
    grays.push(f.gray);
    if (i >= step) {
      const m = globalMotion(grays[i - step], f.gray, AW, ah);
      motion.push({ frame: i, ...m });
      residual.push(m.error);
    } else {
      motion.push(null);
      residual.push(0);
    }
    if (i >= step) grays[i - step] = new Float32Array(0); // keep memory flat
    if (i % 5 === 0) {
      for (let y = 0; y < ah; y++) {
        let m = 0;
        for (let x = 0; x < AW; x += 4) m = Math.max(m, f.gray[y * AW + x]);
        rowMax[y] = Math.max(rowMax[y], m);
      }
    }
    prev = f;
    if (onProgress && i % 60 === 0) onProgress(i, total);
  });

  const n = hd.length;
  if (n === 0) throw new MediaError("No frames could be decoded.");
  const boundaries = detectBoundaries(hd, pd, luma, hists, fps, opts.sensitivity, opts.minShot);
  const starts = [{ frame: 0, type: "start" as Transition }, ...boundaries.filter((b) => b.frame > 0 && b.frame < n)];
  const shots: Shot[] = [];
  for (let s = 0; s < starts.length; s++) {
    const a = starts[s].frame;
    const b = s + 1 < starts.length ? starts[s + 1].frame : n;
    if (b <= a) continue;
    const vx: number[] = [];
    const vy: number[] = [];
    const vz: number[] = [];
    const act: number[] = [];
    for (let i = a + step; i < b; i++) {
      const m = motion[i];
      if (!m) continue;
      const perSec = fps / step;
      vx.push((m.dx / AW) * perSec);
      vy.push((m.dy / AW) * perSec);
      vz.push(Math.log(m.zoom) * perSec);
      act.push(residual[i]);
    }
    const mx = median(vx);
    const my = median(vy);
    const mz = median(vz);
    const movedShare = vx.filter((v, i) => v !== 0 || vy[i] !== 0).length / Math.max(1, vx.length);
    const jitter = vx.length > 2 && movedShare > 0.5 ? Math.sqrt(vx.reduce((t, v, i) => t + (v - mx) ** 2 + (vy[i] - my) ** 2, 0) / vx.length) : 0;
    const speeds = vx.map((x, i) => Math.hypot(x - 0, vy[i]) + 0.5 * Math.abs(vz[i]));
    const third = (q: number) => {
      const part = speeds.slice(Math.floor((q * speeds.length) / 3), Math.floor(((q + 1) * speeds.length) / 3));
      return part.length ? part.reduce((t, v) => t + v, 0) / part.length : 0;
    };
    const curve = [third(0), third(1), third(2)];
    const ease = easeLabel(curve);
    const mid = Math.floor((a + b) / 2);
    const pixels = new Uint8Array(tinies[mid].length * 3);
    pixels.set(tinies[a + Math.floor((b - a) / 4)], 0);
    pixels.set(tinies[mid], tinies[mid].length);
    pixels.set(tinies[Math.min(b - 1, a + Math.floor((3 * (b - a)) / 4))], 2 * tinies[mid].length);
    const meanOf = (arr: number[]) => arr.slice(a, b).reduce((t, v) => t + v, 0) / (b - a);
    const shotLuma = meanOf(luma);
    shots.push({
      index: shots.length + 1,
      start: round(start + a / fps),
      end: round(start + b / fps),
      duration: round((b - a) / fps),
      transitionIn: starts[s].type,
      camera: vx.length ? cameraLabel(mx, my, mz, jitter) : "static",
      motion: round(Math.hypot(mx, my), 3),
      ease,
      speedCurve: curve.map((v) => round(v, 3)),
      activity: round(median(act), 3),
      luma: round(shotLuma, 2),
      saturation: round(meanOf(sat), 2),
      warmth: round(meanOf(warm), 3),
      palette: palette(pixels, 3),
      midFrame: mid,
      black: shotLuma < 0.04 || undefined,
    });
  }

  // Overall look from the tiny frames (every few frames).
  const all: number[] = [];
  const tones = { shadows: [0, 0, 0, 0], midtones: [0, 0, 0, 0], highlights: [0, 0, 0, 0] };
  const sample: number[] = [];
  for (let i = 0; i < n; i += Math.max(1, Math.round(n / 300))) {
    const t = tinies[i];
    for (let p = 0; p < t.length; p += 3) {
      const y = (0.2126 * t[p] + 0.7152 * t[p + 1] + 0.0722 * t[p + 2]) / 255;
      all.push(y);
      const bucket = y < 0.25 ? tones.shadows : y > 0.7 ? tones.highlights : tones.midtones;
      bucket[0] += t[p];
      bucket[1] += t[p + 1];
      bucket[2] += t[p + 2];
      bucket[3]++;
      if (p % 12 === 0) sample.push(t[p], t[p + 1], t[p + 2]);
    }
  }
  all.sort((x, y) => x - y);
  const pct = (q: number) => all[Math.min(all.length - 1, Math.floor(q * all.length))] ?? 0;
  const toneHex = (b: number[]) => (b[3] ? hex(b[0] / b[3], b[1] / b[3], b[2] / b[3]) : "n/a");
  let bars = 0;
  while (bars < ah / 3 && rowMax[bars] < 0.06 && rowMax[ah - 1 - bars] < 0.06) bars++;
  const mean = (arr: number[]) => arr.reduce((t, v) => t + v, 0) / arr.length;

  return {
    file,
    info,
    analysedFps: fps,
    frames: n,
    shots,
    look: {
      luma: round(mean(luma), 2),
      contrast: round(pct(0.95) - pct(0.05), 2),
      saturation: round(mean(sat), 2),
      warmth: round(mean(warm), 3),
      shadows: toneHex(tones.shadows),
      midtones: toneHex(tones.midtones),
      highlights: toneHex(tones.highlights),
      palette: palette(Uint8Array.from(sample), 5),
      letterbox: bars > 1 ? round(bars / ah, 3) : undefined,
    },
  };
}

/** Grabs frames by analysis-frame index at a given width, in one decode pass. */
export async function grabFrames(file: string, info: VideoInfo, fps: number, frames: number[], width: number, start?: number): Promise<Map<number, Rgba>> {
  const height = Math.max(8, Math.round(width / info.aspect / 2) * 2);
  const wanted = [...new Set(frames)].sort((a, b) => a - b);
  const out = new Map<number, Rgba>();
  if (!wanted.length) return out;
  await decodeFrames(file, { fps, width, height, start, select: wanted }, (rgb, i) => {
    const data = new Uint8Array(width * height * 4);
    for (let p = 0, q = 0; p < rgb.length; p += 3, q += 4) {
      data[q] = rgb[p];
      data[q + 1] = rgb[p + 1];
      data[q + 2] = rgb[p + 2];
      data[q + 3] = 255;
    }
    if (i < wanted.length) out.set(wanted[i], { width, height, data });
  });
  return out;
}

/** A labelled contact sheet as JPEG, sized to stay around a thousand image tokens. */
export async function sheetJpeg(cells: Array<{ image: Rgba; label: string }>, columns: number): Promise<Buffer> {
  return encodeJpeg(contactSheet(cells, columns), 5);
}

// ---------------------------------------------------------------------------
// Edit summary
// ---------------------------------------------------------------------------

export interface BeatInfo {
  tempo: number;
  beats: number[];
  onsets: Array<[number, number]>;
}

/** Plain-language pacing, camera and look summary, plus numbers the model can plan with. */
export function summarise(a: VideoAnalysis, beats?: BeatInfo) {
  const shots = a.shots.filter((s) => !s.black);
  const lengths = shots.map((s) => s.duration);
  const span = a.frames / a.analysedFps;
  const cuts = a.shots.filter((s) => s.transitionIn !== "start");
  const transitions: Record<string, number> = {};
  for (const s of cuts) transitions[s.transitionIn] = (transitions[s.transitionIn] ?? 0) + 1;
  const cameras: Record<string, number> = {};
  for (const s of shots) cameras[s.camera] = (cameras[s.camera] ?? 0) + 1;
  // Pacing over time: median shot length per quarter.
  const quarters = [0, 1, 2, 3].map((q) => {
    const from = a.shots[0]?.start + (q * span) / 4;
    const to = from + span / 4;
    return round(median(shots.filter((s) => s.start >= from && s.start < to).map((s) => s.duration)), 2);
  });

  let music: Record<string, unknown> | undefined;
  if (beats && beats.beats.length > 4) {
    const beatLen = 60 / beats.tempo;
    const tol = Math.max(1.5 / a.analysedFps, 0.06);
    const near = (t: number, list: number[]) => list.some((b) => Math.abs(b - t) <= tol);
    const onsetTimes = beats.onsets.filter(([, s]) => s > 0.25).map(([t]) => t);
    const onBeat = cuts.filter((c) => near(c.start, beats.beats)).length;
    const onHalf = cuts.filter((c) => near(c.start, beats.beats.slice(0, -1).map((b, i) => (b + beats.beats[i + 1]) / 2))).length;
    const onOnset = cuts.filter((c) => near(c.start, onsetTimes)).length;
    music = {
      tempo: beats.tempo,
      cutsOnBeat: cuts.length ? round(onBeat / cuts.length, 2) : 0,
      cutsOnHalfBeat: cuts.length ? round(onHalf / cuts.length, 2) : 0,
      cutsOnHits: cuts.length ? round(onOnset / cuts.length, 2) : 0,
      medianShotBeats: round(median(lengths) / beatLen, 2),
    };
  }

  const cpm = span > 0 ? (cuts.length / span) * 60 : 0;
  const pace = cpm > 40 ? "very fast" : cpm > 20 ? "fast" : cpm > 8 ? "moderate" : "slow";
  const topCamera = Object.entries(cameras).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${Math.round((100 * v) / Math.max(1, shots.length))}%`);
  const look = a.look;
  const words = [
    `${pace} cutting: ${cuts.length} transitions in ${round(span, 1)} s (${round(cpm, 1)}/min), median shot ${round(median(lengths), 2)} s`,
    quarters.some((q) => q > 0) ? `shot length by quarter ${quarters.join(" / ")} s` : "",
    Object.keys(transitions).length ? `transitions ${Object.entries(transitions).map(([k, v]) => `${k} ${v}`).join(", ")}` : "",
    `camera ${topCamera.join(", ")}`,
    `look: ${look.luma < 0.3 ? "dark" : look.luma > 0.6 ? "bright" : "mid"} (${look.luma}), contrast ${look.contrast}, saturation ${look.saturation < 0.2 ? "muted" : look.saturation > 0.45 ? "vivid" : "normal"} (${look.saturation}), ${look.warmth > 0.03 ? "warm" : look.warmth < -0.03 ? "cool" : "neutral"}${look.letterbox ? `, letterboxed ${Math.round(look.letterbox * 100)}% top/bottom` : ""}`,
    music ? `music ${music.tempo} BPM, ${Math.round(Number(music.cutsOnBeat) * 100)}% of cuts on the beat, about ${music.medianShotBeats} beats per shot` : "",
  ].filter(Boolean);

  return {
    summary: words.join("; "),
    pacing: {
      shots: shots.length,
      cutsPerMinute: round(cpm, 1),
      medianShot: round(median(lengths), 2),
      meanShot: round(lengths.reduce((t, v) => t + v, 0) / Math.max(1, lengths.length), 2),
      shortest: lengths.length ? Math.min(...lengths) : 0,
      longest: lengths.length ? Math.max(...lengths) : 0,
      byQuarter: quarters,
    },
    transitions,
    cameras,
    music,
  };
}
