// Point tracking by normalized cross-correlation (NCC) with sub-pixel refinement.
// Works on grayscale frames in image pixels; callers convert to composition pixels.

export interface GrayFrame {
  width: number;
  height: number;
  data: Float32Array;
}

export interface TrackOptions {
  /** Half-size of the template patch, in image pixels. */
  patchRadius: number;
  /** How far to search around the predicted position, in image pixels. */
  searchRadius: number;
  /** Matches below this NCC are reported as lost (the track keeps going on prediction). */
  minConfidence: number;
  /** How much a confident match refreshes the template (0 = never). */
  templateUpdate: number;
}

export interface TrackSample {
  x: number;
  y: number;
  confidence: number;
  lost: boolean;
}

export const DEFAULT_TRACK_OPTIONS: TrackOptions = { patchRadius: 12, searchRadius: 24, minConfidence: 0.6, templateUpdate: 0.15 };

function extractPatch(frame: GrayFrame, cx: number, cy: number, r: number): Float32Array | null {
  const x0 = Math.round(cx) - r;
  const y0 = Math.round(cy) - r;
  if (x0 < 0 || y0 < 0 || x0 + 2 * r >= frame.width || y0 + 2 * r >= frame.height) {
    return null;
  }
  const size = 2 * r + 1;
  const patch = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = (y0 + y) * frame.width + x0;
    for (let x = 0; x < size; x++) patch[y * size + x] = frame.data[row + x];
  }
  return patch;
}

function normalize(patch: Float32Array): { values: Float32Array; norm: number } {
  let mean = 0;
  for (const v of patch) mean += v;
  mean /= patch.length;
  const values = new Float32Array(patch.length);
  let norm = 0;
  for (let i = 0; i < patch.length; i++) {
    values[i] = patch[i] - mean;
    norm += values[i] * values[i];
  }
  return { values, norm: Math.sqrt(norm) };
}

/** NCC between the template and the frame window centred at integer (cx, cy). */
function nccAt(frame: GrayFrame, template: { values: Float32Array; norm: number }, cx: number, cy: number, r: number): number {
  const size = 2 * r + 1;
  const x0 = cx - r;
  const y0 = cy - r;
  if (x0 < 0 || y0 < 0 || x0 + size > frame.width || y0 + size > frame.height) return -1;
  let sum = 0;
  let sumSq = 0;
  let cross = 0;
  for (let y = 0; y < size; y++) {
    const row = (y0 + y) * frame.width + x0;
    for (let x = 0; x < size; x++) {
      const v = frame.data[row + x];
      sum += v;
      sumSq += v * v;
      cross += v * template.values[y * size + x];
    }
  }
  const n = size * size;
  const variance = sumSq - (sum * sum) / n;
  if (variance <= 1e-6 || template.norm <= 1e-6) return 0;
  // The template is zero-mean, so the window's mean drops out of the cross term.
  return cross / (Math.sqrt(variance) * template.norm);
}

function parabolaOffset(left: number, centre: number, right: number): number {
  const denom = left - 2 * centre + right;
  if (Math.abs(denom) < 1e-9) return 0;
  return Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom));
}

/** Track each start point through the frames (frame 0 is the reference). */
export function trackPoints(frames: GrayFrame[], starts: Array<[number, number]>, opts: Partial<TrackOptions> = {}): TrackSample[][] {
  const o = { ...DEFAULT_TRACK_OPTIONS, ...opts };
  return starts.map(([sx, sy]) => {
    const samples: TrackSample[] = [{ x: sx, y: sy, confidence: 1, lost: false }];
    const first = extractPatch(frames[0], sx, sy, o.patchRadius);
    if (!first) {
      throw new Error(`Point (${sx.toFixed(0)}, ${sy.toFixed(0)}) is too close to the frame edge to track; move it inward or use a smaller patch.`);
    }
    let templateRaw = first;
    let template = normalize(templateRaw);
    let vx = 0;
    let vy = 0;
    for (let f = 1; f < frames.length; f++) {
      const frame = frames[f];
      const prev = samples[f - 1];
      const px = Math.round(prev.x + vx);
      const py = Math.round(prev.y + vy);
      let best = -2;
      let bx = px;
      let by = py;
      // Coarse pass every 2 px, then a fine pass around the best.
      for (let dy = -o.searchRadius; dy <= o.searchRadius; dy += 2) {
        for (let dx = -o.searchRadius; dx <= o.searchRadius; dx += 2) {
          const score = nccAt(frame, template, px + dx, py + dy, o.patchRadius);
          if (score > best) {
            best = score;
            bx = px + dx;
            by = py + dy;
          }
        }
      }
      const cx0 = bx;
      const cy0 = by;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const score = nccAt(frame, template, cx0 + dx, cy0 + dy, o.patchRadius);
          if (score > best) {
            best = score;
            bx = cx0 + dx;
            by = cy0 + dy;
          }
        }
      }
      const sx2 = bx + parabolaOffset(nccAt(frame, template, bx - 1, by, o.patchRadius), best, nccAt(frame, template, bx + 1, by, o.patchRadius));
      const sy2 = by + parabolaOffset(nccAt(frame, template, bx, by - 1, o.patchRadius), best, nccAt(frame, template, bx, by + 1, o.patchRadius));
      const lost = best < o.minConfidence;
      const x = lost ? prev.x + vx : sx2;
      const y = lost ? prev.y + vy : sy2;
      samples.push({ x, y, confidence: Math.max(0, best), lost });
      if (!lost) {
        vx = 0.5 * vx + 0.5 * (x - prev.x);
        vy = 0.5 * vy + 0.5 * (y - prev.y);
        if (o.templateUpdate > 0 && best > 0.85) {
          const fresh = extractPatch(frame, x, y, o.patchRadius);
          if (fresh) {
            const mixed = new Float32Array(templateRaw.length);
            for (let i = 0; i < mixed.length; i++) mixed[i] = (1 - o.templateUpdate) * templateRaw[i] + o.templateUpdate * fresh[i];
            templateRaw = mixed;
            template = normalize(templateRaw);
          }
        }
      }
    }
    return samples;
  });
}
