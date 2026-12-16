// Searchable index of a footage folder (scenepacks): one record per shot with look, motion, faces,
// sharpness, dialogue and image-search vectors. Built once, then searched by text, dialogue or a reference frame.
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";

export const INDEX_VERSION = 1;

export interface IndexedShot {
  /** "<file>#<n>" */
  id: string;
  file: string;
  n: number;
  start: number;
  end: number;
  camera: string;
  ease: string;
  motion: number;
  activity: number;
  luma: number;
  sat: number;
  warmth: number;
  colors: string[];
  faces: number;
  faceSize: number;
  sharp: number;
  speech?: string;
  /** Rows of this shot in the file's vector table. */
  rows: [number, number];
}

export interface IndexedFile {
  file: string;
  size: number;
  mtimeMs: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  transcribed: boolean;
  dim: number;
  shots: IndexedShot[];
}

export interface FootageIndex {
  version: number;
  model: string;
  root: string;
  files: Record<string, IndexedFile>;
}

/** Index folder: inside the footage folder if writable, else under fallbackRoot. */
export function indexDir(root: string, fallbackRoot: string): string {
  const inside = path.join(root, ".ae-mcp-index");
  try {
    fs.mkdirSync(inside, { recursive: true });
    fs.accessSync(inside, fs.constants.W_OK);
    return inside;
  } catch {
    const other = path.join(fallbackRoot, "index", createHash("sha1").update(path.resolve(root).toLowerCase()).digest("hex").slice(0, 16));
    fs.mkdirSync(other, { recursive: true });
    return other;
  }
}

export function vectorFile(dir: string, rel: string): string {
  return path.join(dir, `${createHash("sha1").update(rel).digest("hex").slice(0, 20)}.f32`);
}

export function loadIndex(dir: string, root: string, model: string): FootageIndex {
  try {
    const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as FootageIndex;
    if (index.version === INDEX_VERSION && index.model === model) return index;
  } catch {
    /* new index */
  }
  return { version: INDEX_VERSION, model, root, files: {} };
}

export function saveIndex(dir: string, index: FootageIndex): void {
  const tmp = path.join(dir, "index.json.tmp");
  fs.writeFileSync(tmp, JSON.stringify(index));
  fs.renameSync(tmp, path.join(dir, "index.json"));
}

const vectorCache = new Map<string, { mtimeMs: number; data: Float32Array }>();

export function loadVectors(file: string): Float32Array {
  const stat = fs.statSync(file);
  const hit = vectorCache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.data;
  const buf = fs.readFileSync(file);
  const data = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  vectorCache.set(file, { mtimeMs: stat.mtimeMs, data });
  return data;
}

export type ShotType = "closeup" | "medium" | "wide";

/** From the largest face's height as a share of the frame. */
export function shotType(s: Pick<IndexedShot, "faces" | "faceSize">): ShotType {
  if (s.faces > 0 && s.faceSize >= 0.28) return "closeup";
  if (s.faces > 0 && s.faceSize >= 0.1) return "medium";
  return "wide";
}

export interface SearchFilters {
  minDuration?: number;
  maxDuration?: number;
  camera?: string;
  shotType?: ShotType;
  minFaces?: number;
  maxFaces?: number;
  brightness?: "dark" | "mid" | "bright";
  sharpOnly?: boolean;
  files?: string[];
  exclude?: string[];
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").split(/\s+/).filter(Boolean);
}

/** Share of the query's words found in the shot's dialogue, with a bonus for the exact phrase. */
export function dialogueScore(speech: string | undefined, query: string): number {
  if (!speech) return 0;
  const want = words(query);
  if (!want.length) return 0;
  const have = new Set(words(speech));
  const share = want.filter((w) => have.has(w)).length / want.length;
  const phrase = words(speech).join(" ").includes(want.join(" ")) ? 0.5 : 0;
  return share + phrase;
}

export interface Ranked {
  shot: IndexedShot;
  score: number;
  visual?: number;
  dialogue?: number;
}

/**
 * Ranks shots. vectors(file) returns that file's vector table; query is a unit vector (text or frame) or undefined.
 * Visual score: best match over the shot's frames.
 */
export function rankShots(
  index: FootageIndex,
  vectors: (file: string) => Float32Array,
  opts: { query?: number[]; dialogue?: string; filters?: SearchFilters },
): Ranked[] {
  const f = opts.filters ?? {};
  const shots = Object.values(index.files).flatMap((file) => file.shots);
  const sharpSorted = shots.map((s) => s.sharp).sort((a, b) => a - b);
  const sharpFloor = sharpSorted[Math.floor(sharpSorted.length * 0.25)] ?? 0;
  const exclude = new Set(f.exclude ?? []);
  const out: Ranked[] = [];
  for (const shot of shots) {
    const dur = shot.end - shot.start;
    if (exclude.has(shot.id)) continue;
    if (f.files && !f.files.some((x) => shot.file.toLowerCase().includes(x.toLowerCase()))) continue;
    if (f.minDuration !== undefined && dur < f.minDuration) continue;
    if (f.maxDuration !== undefined && dur > f.maxDuration) continue;
    if (f.camera && !shot.camera.includes(f.camera)) continue;
    if (f.shotType && shotType(shot) !== f.shotType) continue;
    if (f.minFaces !== undefined && shot.faces < f.minFaces) continue;
    if (f.maxFaces !== undefined && shot.faces > f.maxFaces) continue;
    if (f.brightness === "dark" && shot.luma >= 0.3) continue;
    if (f.brightness === "bright" && shot.luma <= 0.55) continue;
    if (f.brightness === "mid" && (shot.luma < 0.25 || shot.luma > 0.65)) continue;
    if (f.sharpOnly && shot.sharp < sharpFloor) continue;
    let visual: number | undefined;
    if (opts.query) {
      const table = vectors(shot.file);
      const dim = opts.query.length;
      visual = -Infinity;
      for (let r = shot.rows[0]; r < shot.rows[1]; r++) {
        let dot = 0;
        for (let d = 0; d < dim; d++) dot += table[r * dim + d] * opts.query[d];
        visual = Math.max(visual, dot);
      }
    }
    const dialogue = opts.dialogue ? dialogueScore(shot.speech, opts.dialogue) : undefined;
    if (opts.dialogue && !opts.query && !dialogue) continue;
    out.push({ shot, visual, dialogue, score: (visual ?? 0) * (opts.dialogue ? 4 : 1) + (dialogue ?? 0) });
  }
  return out.sort((a, b) => b.score - a.score);
}
