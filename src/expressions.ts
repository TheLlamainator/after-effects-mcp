// Expression presets: ready-made After Effects expressions with parameters.

export const EXPRESSION_PRESETS = [
  "wiggle", "loop", "bounce", "spin", "oscillate", "follow", "lookAt", "link", "typewriter", "counter", "audio", "random", "smooth",
] as const;

type Params = Record<string, unknown>;
const num = (p: Params, key: string, fallback: number): number => (typeof p[key] === "number" ? (p[key] as number) : fallback);
const str = (p: Params, key: string, fallback: string): string => (typeof p[key] === "string" ? (p[key] as string) : fallback);

/** Expression source for a preset. Exported for tests. */
export function expressionPreset(preset: (typeof EXPRESSION_PRESETS)[number], p: Params = {}): string {
  const layer = (key: string) => {
    const name = p[key];
    if (typeof name !== "string" && typeof name !== "number") throw new Error(`Preset '${preset}' needs ${key}.`);
    return `thisComp.layer(${JSON.stringify(name)})`;
  };
  const axis = ({ x: 0, y: 1, z: 2 } as Record<string, number>)[str(p, "axis", "")];
  switch (preset) {
    case "wiggle": {
      const w = `wiggle(${num(p, "frequency", 2)}, ${num(p, "amplitude", 30)})`;
      const posterize = typeof p.fps === "number" ? `posterizeTime(${p.fps});\n` : "";
      return axis === undefined ? `${posterize}${w}` : `${posterize}var w = ${w};\nvar r = value instanceof Array ? value.slice() : value;\nif (r instanceof Array) { r[${axis}] = w[${axis}]; r } else w;`;
    }
    case "loop":
      return `loop${str(p, "direction", "out") === "in" ? "In" : "Out"}(${JSON.stringify(str(p, "type", "cycle"))})`;
    case "bounce":
      return `var amp = ${num(p, "amplitude", 0.06)}, freq = ${num(p, "frequency", 3)}, decay = ${num(p, "decay", 6)};
var n = 0;
if (numKeys > 0) { n = nearestKey(time).index; if (key(n).time > time) n--; }
var t = n == 0 ? 0 : time - key(n).time;
if (n > 0 && t < 1) {
  var v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);
  value + v * amp * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t);
} else { value; }`;
    case "spin":
      return `value + time * ${num(p, "degreesPerSecond", 90)}`;
    case "oscillate":
      return `var o = ${num(p, "amplitude", 50)} * Math.sin((time * ${num(p, "frequency", 1)} + ${num(p, "phase", 0)}) * 2 * Math.PI);
if (value instanceof Array) { var r = value.slice(); r[${axis ?? 1}] += o; r } else { value + o; }`;
    case "follow":
      return `var L = ${layer("layer")};
var d = ${num(p, "delayFrames", 5)} * thisComp.frameDuration;
L.toComp(L.anchorPoint, time - d) + [${num(p, "offsetX", 0)}, ${num(p, "offsetY", 0)}]`;
    case "lookAt":
      return `var L = ${layer("layer")};
var d = L.toComp(L.anchorPoint) - toComp(anchorPoint);
radiansToDegrees(Math.atan2(d[1], d[0])) + ${num(p, "offset", 0)}`;
    case "link": {
      const accessor = str(p, "property", "transform.opacity");
      if (!/^[A-Za-z_][\w.]*(\(\s*"[^"]*"\s*\)[\w.]*)*$/.test(accessor)) throw new Error("link.property must be like transform.rotation or effect(\"Slider Control\")(\"Slider\").");
      return `${layer("layer")}.${accessor} * ${num(p, "multiplier", 1)} + ${num(p, "add", 0)}`;
    }
    case "typewriter":
      return `var t = Math.max(0, time - ${num(p, "startTime", 0)});
var s = String(value);
var n = Math.min(s.length, Math.floor(t * ${num(p, "charsPerSecond", 15)}));
s.substr(0, n)${p.cursor ? ' + (n < s.length || Math.floor(time * 2) % 2 == 0 ? "|" : "")' : ""}`;
    case "counter": {
      const decimals = num(p, "decimals", 0);
      const start = num(p, "startTime", 0);
      const commas = p.commas ? '.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",")' : "";
      return `var v = linear(time, ${start}, ${start + num(p, "duration", 2)}, ${num(p, "from", 0)}, ${num(p, "to", 100)});
${JSON.stringify(str(p, "prefix", ""))} + v.toFixed(${decimals})${commas} + ${JSON.stringify(str(p, "suffix", ""))}`;
    }
    case "audio":
      return `var a = thisComp.layer(${JSON.stringify(str(p, "audioLayer", "Audio Amplitude"))}).effect(${JSON.stringify(str(p, "channel", "Both Channels"))})("Slider");
var v = linear(a, 0, ${num(p, "inputMax", 20)}, ${num(p, "outputMin", 100)}, ${num(p, "outputMax", 130)});
value instanceof Array ? (value.length == 3 ? [v, v, v] : [v, v]) : v`;
    case "random":
      return `seedRandom(${num(p, "seed", 1)}, ${p.everyFrame ? "false" : "true"});
random(${num(p, "min", 0)}, ${num(p, "max", 100)})`;
    case "smooth":
      return `smooth(${num(p, "width", 0.2)}, ${num(p, "samples", 5)})`;
  }
}
