// Subtitles and beats for media files: embedded and sidecar subtitles via ffprobe/ffmpeg,
// speech-to-text and beat detection through the Python helper (scripts/media_tools.py).
import { execFile, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
export const MEDIA_SCRIPT = path.join(__dirname, "scripts", "media_tools.py");

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** [start, end, word, probability] as produced by the helper. */
export type Word = [number, number, string, number];

export interface Segment {
  start: number;
  end: number;
  text: string;
  words: Word[];
}

export class MediaError extends Error {}

// ---------------------------------------------------------------------------
// SRT
// ---------------------------------------------------------------------------

function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export function formatSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join("\n");
}

function parseTime(s: string): number {
  const m = s.trim().match(/^(?:(\d+):)?(\d+):(\d+)(?:[,.](\d+))?$/);
  if (!m) throw new MediaError(`Bad subtitle time '${s}'.`);
  const frac = m[4] ? Number(`0.${m[4]}`) : 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac;
}

/** Parses SRT or WebVTT. Formatting tags are removed. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/^﻿/, "").replace(/\r/g, "").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const timeLine = lines.findIndex((l) => l.includes("-->"));
    if (timeLine < 0) continue;
    const [a, b] = lines[timeLine].split("-->");
    const body = lines
      .slice(timeLine + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\{\\[^}]*\}/g, "")
      .trim();
    if (!body) continue;
    cues.push({ start: parseTime(a), end: parseTime(b.trim().split(/\s+/)[0]), text: body });
  }
  return cues;
}

// ---------------------------------------------------------------------------
// Caption layout from word timings
// ---------------------------------------------------------------------------

export interface CueOptions {
  maxCharsPerLine?: number;
  maxLines?: number;
  maxDuration?: number;
  wordsPerCue?: number;
}

function wrap(words: string[], maxChars: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  if (lines.length === 2) {
    // Two lines: split where the longer line is shortest, so no word is left on its own.
    let best = lines;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
      if (pair.every((l) => l.length <= maxChars) && Math.max(...pair.map((l) => l.length)) < Math.max(...best.map((l) => l.length))) {
        best = pair;
      }
    }
    return best;
  }
  return lines;
}

/** Groups timed words into readable cues: break at sentence ends, pauses, the line budget or maxDuration. */
export function buildCues(segments: Segment[], opts: CueOptions = {}): Cue[] {
  const maxChars = opts.maxCharsPerLine ?? 42;
  const maxLines = opts.maxLines ?? 2;
  const maxDuration = opts.maxDuration ?? 6;
  const words = segments.flatMap((s) =>
    s.words.length ? s.words.map(([start, end, text]) => ({ start, end, text: text.trim() })) : [{ start: s.start, end: s.end, text: s.text.trim() }],
  ).filter((w) => w.text);
  const cues: Cue[] = [];
  let current: typeof words = [];
  const flush = () => {
    if (!current.length) return;
    const lines = wrap(current.map((w) => w.text), maxChars);
    cues.push({ start: current[0].start, end: current[current.length - 1].end, text: lines.join("\n") });
    current = [];
  };
  for (const w of words) {
    if (current.length) {
      const last = current[current.length - 1];
      const candidate = [...current.map((c) => c.text), w.text];
      const tooLong = opts.wordsPerCue ? current.length >= opts.wordsPerCue : wrap(candidate, maxChars).length > maxLines;
      const pause = w.start - last.end > 0.6;
      const sentenceEnd = !opts.wordsPerCue && /[.!?…]["')\]]?$/.test(last.text) && current.map((c) => c.text).join(" ").length >= 16;
      if (tooLong || pause || sentenceEnd || w.end - current[0].start > maxDuration) flush();
    }
    current.push(w);
  }
  flush();
  // Keep each cue on screen until shortly before the next one (no flicker between close cues).
  for (let i = 0; i + 1 < cues.length; i++) {
    const gap = cues[i + 1].start - cues[i].end;
    if (gap > 0 && gap < 0.3) cues[i].end = cues[i + 1].start;
  }
  return cues;
}

// ---------------------------------------------------------------------------
// ffmpeg / ffprobe
// ---------------------------------------------------------------------------

export function run(cmd: string, args: string[], timeoutMs = 600_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
        reject(new MediaError(missing ? `${cmd} was not found. Install ffmpeg and put it on PATH, or set AE_MCP_FFMPEG.` : `${path.basename(cmd)} failed: ${String(stderr || error.message).trim().split("\n").slice(-3).join(" ")}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

export function ffmpegPath(): string {
  return process.env.AE_MCP_FFMPEG || "ffmpeg";
}

export function ffprobePath(): string {
  const ff = process.env.AE_MCP_FFMPEG;
  if (ff) {
    const probe = path.join(path.dirname(ff), path.basename(ff).replace(/ffmpeg/i, "ffprobe"));
    if (fs.existsSync(probe)) return probe;
  }
  return "ffprobe";
}

export interface SubtitleStream {
  index: number;
  codec: string;
  language?: string;
  title?: string;
  isText: boolean;
  default?: boolean;
}

const BITMAP_SUBS = new Set(["hdmv_pgs_subtitle", "dvd_subtitle", "dvb_subtitle", "xsub", "dvb_teletext"]);

export async function probe(file: string): Promise<{ duration?: number; hasAudio: boolean; hasVideo: boolean; subtitles: SubtitleStream[] }> {
  const out = JSON.parse(await run(ffprobePath(), ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], 60_000));
  const streams: Array<Record<string, any>> = out.streams ?? [];
  return {
    duration: out.format?.duration ? Number(out.format.duration) : undefined,
    hasAudio: streams.some((s) => s.codec_type === "audio"),
    hasVideo: streams.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic),
    subtitles: streams
      .filter((s) => s.codec_type === "subtitle")
      .map((s) => ({
        index: s.index,
        codec: s.codec_name,
        language: s.tags?.language,
        title: s.tags?.title,
        isText: !BITMAP_SUBS.has(s.codec_name),
        default: s.disposition?.default === 1 || undefined,
      })),
  };
}

export async function extractSubtitleStream(file: string, streamIndex: number, outPath: string): Promise<Cue[]> {
  await run(ffmpegPath(), ["-y", "-v", "error", "-i", file, "-map", `0:${streamIndex}`, "-f", "srt", outPath]);
  return parseSubtitles(fs.readFileSync(outPath, "utf8"));
}

/** Subtitle files next to the media: name.srt, name.en.srt, name.vtt ... */
export function findSidecars(file: string): string[] {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file)).toLowerCase();
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => {
        const lower = f.toLowerCase();
        return (lower.endsWith(".srt") || lower.endsWith(".vtt")) && (lower.startsWith(base + ".") || path.basename(lower, path.extname(lower)) === base);
      })
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/** Mono WAV for analysis, optionally a section of the file. */
export async function extractAudio(file: string, outPath: string, sampleRate: number, start?: number, duration?: number): Promise<void> {
  const args = ["-y", "-v", "error"];
  if (start) args.push("-ss", String(start));
  args.push("-i", file);
  if (duration) args.push("-t", String(duration));
  args.push("-vn", "-ac", "1", "-ar", String(sampleRate), "-c:a", "pcm_s16le", outPath);
  await run(ffmpegPath(), args);
}

// ---------------------------------------------------------------------------
// Python helper
// ---------------------------------------------------------------------------

export function findPython(): string | null {
  if (process.env.AE_MCP_PYTHON) return process.env.AE_MCP_PYTHON;
  const venv = process.platform === "win32" ? path.join(ROOT, ".venv-media", "Scripts", "python.exe") : path.join(ROOT, ".venv-media", "bin", "python");
  return fs.existsSync(venv) ? venv : null;
}

export const SETUP_HINT = "Run 'npm run setup-media' in the MCP server folder (speech-to-text, beats, faces), with '-- --search' for search-footage, or set AE_MCP_PYTHON to a Python that has the packages.";

/** Runs a helper command. Progress lines are passed to onProgress; resolves with the result data. */
export function runHelper<T>(command: string, args: unknown, onProgress?: (p: { done?: number; total?: number; message?: string }) => void, timeoutMs = 3_600_000): Promise<T> {
  const python = findPython();
  if (!python) return Promise.reject(new MediaError(`Speech-to-text and beat detection need Python. ${SETUP_HINT}`));
  return new Promise((resolve, reject) => {
    const child = spawn(python, [MEDIA_SCRIPT, command], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } });
    let buffer = "";
    let stderr = "";
    let result: { ok: boolean; data?: T; error?: string } | undefined;
    const timer = setTimeout(() => {
      child.kill();
      reject(new MediaError(`${command} took longer than ${Math.round(timeoutMs / 60000)} minutes.`));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        try {
          if (line.startsWith("PROGRESS ")) onProgress?.(JSON.parse(line.slice(9)));
          else if (line.startsWith("RESULT ")) result = JSON.parse(line.slice(7));
        } catch {
          /* ignore malformed lines */
        }
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new MediaError(`Could not start Python (${python}): ${error.message}. ${SETUP_HINT}`));
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (result?.ok) resolve(result.data as T);
      else {
        const message = result?.error ?? stderr.trim().split("\n").slice(-3).join(" ") ?? "no output";
        reject(new MediaError(/No module named/.test(message) ? `${message}. ${SETUP_HINT}` : message));
      }
    });
    child.stdin.end(JSON.stringify(args));
  });
}

// ---------------------------------------------------------------------------
// Long-running helper (faces, image search): models stay loaded between calls
// ---------------------------------------------------------------------------

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (p: { done?: number; total?: number; message?: string }) => void; timer: NodeJS.Timeout };
let worker: ReturnType<typeof spawn> | undefined;
let workerBuffer = "";
let workerStderr = "";
let nextId = 1;
let idleTimer: NodeJS.Timeout | undefined;
const pending = new Map<number, Pending>();
const WORKER_IDLE_MS = 10 * 60_000;

function failAll(message: string) {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new MediaError(/No module named/.test(message) ? `${message}. ${SETUP_HINT}` : message));
    pending.delete(id);
  }
}

function startWorker(): ReturnType<typeof spawn> {
  const python = findPython();
  if (!python) throw new MediaError(`Face tracking and footage search need Python. ${SETUP_HINT}`);
  const child = spawn(python, [MEDIA_SCRIPT, "serve"], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } });
  workerBuffer = "";
  workerStderr = "";
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", (chunk: string) => {
    workerBuffer += chunk;
    let nl;
    while ((nl = workerBuffer.indexOf("\n")) >= 0) {
      const line = workerBuffer.slice(0, nl).trim();
      workerBuffer = workerBuffer.slice(nl + 1);
      const space = line.indexOf(" ");
      if (space < 0) continue;
      let payload: { id?: number; ok?: boolean; data?: unknown; error?: string; done?: number; total?: number; message?: string };
      try {
        payload = JSON.parse(line.slice(space + 1));
      } catch {
        continue;
      }
      const p = payload.id !== undefined ? pending.get(payload.id) : undefined;
      if (!p) continue;
      if (line.startsWith("PROGRESS ")) p.onProgress?.(payload);
      else if (line.startsWith("RESULT ")) {
        clearTimeout(p.timer);
        pending.delete(payload.id!);
        if (payload.ok) p.resolve(payload.data);
        else p.reject(new MediaError(/No module named/.test(payload.error ?? "") ? `${payload.error}. ${SETUP_HINT}` : payload.error ?? "failed"));
      }
    }
  });
  child.stderr!.on("data", (c) => (workerStderr = (workerStderr + c).slice(-4000)));
  child.on("error", (e) => {
    worker = undefined;
    failAll(`Could not start Python: ${e.message}`);
  });
  child.on("close", () => {
    worker = undefined;
    failAll(`The media helper stopped: ${workerStderr.trim().split("\n").slice(-2).join(" ") || "no output"}`);
  });
  return child;
}

/** Sends one request to the long-running helper. */
export function workerCall<T>(command: string, args: unknown, onProgress?: Pending["onProgress"], timeoutMs = 3_600_000): Promise<T> {
  if (!worker) worker = startWorker();
  const w = worker;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending.size === 0) w.kill();
  }, WORKER_IDLE_MS);
  idleTimer.unref();
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new MediaError(`${command} took longer than ${Math.round(timeoutMs / 60000)} minutes.`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, onProgress, timer });
    w.stdin!.write(JSON.stringify({ id, command, args }) + "\n");
  });
}

export function stopWorker(): void {
  worker?.kill();
  worker = undefined;
}
