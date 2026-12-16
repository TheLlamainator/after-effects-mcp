// End-to-end tests: start the real MCP server over stdio and answer its commands with a fake bridge.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverPath = fileURLToPath(new URL("../build/index.js", import.meta.url));
const { encodePng, decodePng } = await import(new URL("../build/image.js", import.meta.url));

/** A 320x180 frame with a checkered 30px square whose centre is at (100 + 60*time, 90). */
function movingSquare(time) {
  const width = 320;
  const height = 180;
  const data = new Uint8Array(width * height * 4);
  const cx = 100 + 60 * time;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inside = Math.abs(x + 0.5 - cx) < 15 && Math.abs(y + 0.5 - 90) < 15;
      const checker = (Math.floor((x + 0.5 - cx + 15) / 5) + Math.floor((y + 0.5 - 75) / 5)) % 2 === 0;
      const v = inside ? (checker ? 250 : 120) : 20;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

// A 1x1 PNG.
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6360f8cfc0f01f0005000201c9fa6e1e0000000049454e44ae426082",
  "hex",
);

function startServer(bridgeDir, env = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: { ...process.env, AE_MCP_BRIDGE_DIR: bridgeDir, ...env },
    stderr: "ignore",
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  return client.connect(transport).then(() => client);
}

/** Polls the command file like the After Effects panel does and answers with handler(command, args). */
function startFakeBridge(bridgeDir, handler) {
  const commandFile = path.join(bridgeDir, "ae_command.json");
  const resultFile = path.join(bridgeDir, "ae_mcp_result.json");
  const seen = new Set();
  const commands = [];
  const timer = setInterval(() => {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(commandFile, "utf8"));
    } catch {
      return;
    }
    if (data.status !== "pending" || seen.has(data.id)) {
      return;
    }
    seen.add(data.id);
    commands.push(data);
    fs.writeFileSync(commandFile, JSON.stringify({ ...data, status: "running" }));
    const result = handler(data.command, data.args);
    const tmp = `${resultFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...result, _requestId: data.id, _commandExecuted: data.command, _durationMs: 1 }));
    fs.renameSync(tmp, resultFile);
  }, 20);
  return { stop: () => clearInterval(timer), commands };
}

function parse(result) {
  const text = result.content.find((c) => c.type === "text");
  return JSON.parse(text.text);
}

let bridgeDir;
let client;
let bridge;

before(async () => {
  bridgeDir = fs.mkdtempSync(path.join(os.tmpdir(), "ae-mcp-bridge-"));
  bridge = startFakeBridge(bridgeDir, (command, args) => {
    switch (command) {
      case "listCompositions":
        return { status: "success", compositions: [{ id: 7, name: "Main" }] };
      case "describeComp":
      case "setProperty":
      case "applyAnimation":
      case "importFootage":
      case "setAttributes":
      case "callMethod":
      case "addLayer":
      case "newProject":
      case "saveProject":
      case "batch":
      case "setCompSettings":
      case "testExpression":
      case "drawShapes":
      case "addCaptions":
      case "addTimedMarkers":
      case "buildEdit":
        return { status: "success", echo: args };
      case "getMediaSource":
        return { status: "success", filePath: path.join(bridgeDir, "clip.mp4"), comp: { id: 7, name: "Main" }, layer: { id: 3, name: "clip.mp4", startTime: 2, stretch: 100 } };
      case "applyTrack":
        return { status: "success", mode: args.mode, tracks: args.tracks };
      case "getAttributes":
        return { status: "success", attributes: { frameRate: 30, duration: 2, time: 0, workAreaStart: 0, workAreaDuration: 1, width: 320 } };
      case "deleteLayer":
        return { status: "error", message: "Layer not found with name 'Nope'" };
      case "exportAnimation":
        return { status: "success", animation: { format: "ae-mcp-animation", source: { layer: { name: "Box" }, layerType: "shape" }, effects: [], properties: [{ name: "Position" }] } };
      case "tryChange":
        for (const frame of args.frames) {
          for (const file of [frame.beforePath, frame.afterPath]) {
            if (file) fs.writeFileSync(file, PNG);
          }
        }
        return { status: "success", kept: !!args.keep, reverted: !args.keep, renderedTimes: args.frames.map((f) => f.time) };
      case "renderFrames":
        for (const frame of args.frames) {
          fs.writeFileSync(frame.outputPath, encodePng(movingSquare(frame.time ?? 0)));
        }
        return { status: "success", compWidth: 320, compHeight: 180, frameRate: 30, frames: args.frames.map((f) => ({ time: f.time ?? 0, outputPath: f.outputPath })) };
      default:
        return { status: "success", command };
    }
  });
  client = await startServer(bridgeDir);
});

after(async () => {
  bridge?.stop();
  await client?.close();
  fs.rmSync(bridgeDir, { recursive: true, force: true });
});

test("lists the consolidated tool set", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const expected of ["get-attributes", "set-attributes", "call-method", "add-layer", "set-selection", "list-fonts", "get-render-queue", "new-project", "open-project", "close-project", "save-project", "describe-comp", "try-change", "undo", "copy-animation", "save-animation", "list-animations", "apply-animation", "get-properties", "set-property", "add-property", "remove-property", "get-keyframes", "edit-keyframes", "get-selection", "run-menu-command", "find-expression-errors", "batch", "apply-effect", "preview", "screenshot", "set-comp-settings", "setup-3d", "expression", "draw", "roto-mask", "track", "get-subtitles", "detect-beats", "analyze-video", "analyze-clips", "build-edit", "track-faces", "index-footage", "search-footage", "import-footage", "add-to-render-queue", "check-bridge"]) {
    assert.ok(names.includes(expected), `missing ${expected}`);
  }
  for (const removed of ["add-any-effect", "mcp_aftereffects_applyEffect", "mcp_aftereffects_applyEffectTemplate", "test-animation", "render-frame-preview", "get-layers", "run-script", "create-text-layer", "setLayerKeyframe"]) {
    assert.ok(!names.includes(removed), `${removed} should be gone`);
  }
  assert.ok(!names.includes("execute-script"), "execute-script must be off by default");
  const preview = tools.find((t) => t.name === "preview");
  assert.equal(preview.annotations.readOnlyHint, true);
  const del = tools.find((t) => t.name === "delete-layer");
  assert.equal(del.annotations.destructiveHint, true);
});

test("a tool call waits for its own result", async () => {
  const result = await client.callTool({ name: "list-compositions", arguments: {} });
  assert.ok(!result.isError);
  const data = parse(result);
  assert.deepEqual(data.compositions, [{ id: 7, name: "Main" }]);
  assert.equal(data._requestId, undefined, "bookkeeping fields are stripped");
});

test("arguments reach the bridge unchanged", async () => {
  const result = await client.callTool({ name: "describe-comp", arguments: { compName: "Main" } });
  assert.deepEqual(parse(result).echo, { compName: "Main" });
});

test("set-property passes paths and keyframes through", async () => {
  const args = { layerName: "Box", path: ["ADBE Transform Group", "ADBE Position"], keyframes: [{ time: 0, value: [0, 0], easyEase: true }, { time: 1, value: [100, 0] }] };
  const result = await client.callTool({ name: "set-property", arguments: args });
  assert.deepEqual(parse(result).echo, args);
});

test("batch rejects unknown commands before reaching the bridge", async () => {
  const result = await client.callTool({ name: "batch", arguments: { commands: [{ command: "executeScript", args: {} }] } });
  assert.equal(result.isError, true);
  const ok = await client.callTool({ name: "batch", arguments: { commands: [{ command: "setProperty", args: { path: "Transform/Opacity", value: 50 } }] } });
  assert.equal(parse(ok).echo.commands[0].command, "setProperty");
});

test("try-change returns before and after images and cleans up", async () => {
  const result = await client.callTool({
    name: "try-change",
    arguments: { times: [0, 1], commands: [{ command: "setProperty", args: { path: "Transform/Opacity", value: 0 } }] },
  });
  assert.ok(!result.isError, JSON.stringify(result));
  assert.equal(result.content.filter((c) => c.type === "image").length, 4);
  const labels = result.content.filter((c) => c.type === "text").map((c) => c.text);
  assert.ok(labels.includes("before @ 0s") && labels.includes("after @ 1s"));
  assert.equal(parse(result).reverted, true);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(fs.readdirSync(bridgeDir).filter((f) => f.startsWith("preview-")), []);
});

test("save, list and apply an animation through the library", async () => {
  const saved = await client.callTool({ name: "save-animation", arguments: { layerName: "Box", name: "pop in", description: "test" } });
  assert.ok(!saved.isError, JSON.stringify(saved));
  const again = await client.callTool({ name: "save-animation", arguments: { layerName: "Box", name: "pop in" } });
  assert.equal(again.isError, true, "no silent overwrite");
  const list = parse(await client.callTool({ name: "list-animations", arguments: {} }));
  assert.equal(list.animations.length, 1);
  assert.equal(list.animations[0].name, "pop in");
  const applied = await client.callTool({ name: "apply-animation", arguments: { name: "pop in", targetLayerNames: ["A", "B"], timeOffset: 0.5 } });
  const echo = parse(applied).echo;
  assert.deepEqual(echo.targetLayerNames, ["A", "B"]);
  assert.equal(echo.animation.properties[0].name, "Position");
  const missing = await client.callTool({ name: "apply-animation", arguments: { name: "nope", useSelection: true } });
  assert.equal(missing.isError, true);
});

test("import-footage resolves home paths and rejects missing files before reaching AE", async () => {
  const home = os.homedir();
  const name = `ae-mcp-test-${process.pid}.txt`;
  fs.writeFileSync(path.join(home, name), "x");
  try {
    const ok = await client.callTool({ name: "import-footage", arguments: { filePath: `~/${name}`, projectFolder: "Footage/Test" } });
    const echo = parse(ok).echo;
    assert.equal(echo.filePath, path.join(home, name));
    assert.equal(echo.projectFolder, "Footage/Test");
    const before = bridge.commands.length;
    const missing = await client.callTool({ name: "import-footage", arguments: { filePath: "~/definitely-not-here-12345.mov" } });
    assert.equal(missing.isError, true);
    assert.match(parse(missing).message, /Not found/);
    assert.equal(bridge.commands.length, before, "nothing was sent to After Effects");
    const partial = await client.callTool({ name: "import-footage", arguments: { filePaths: [`~/${name}`, "~/nope-12345.mov"] } });
    assert.equal(parse(partial).echo.filePaths.length, 2, "a partly valid list is passed on");
  } finally {
    fs.rmSync(path.join(home, name), { force: true });
  }
});

test("new-project and save-project pass resolved paths", async () => {
  const created = parse(await client.callTool({ name: "new-project", arguments: { unsavedChanges: "discard", savePath: "~/AE/new thing" } }));
  assert.equal(created.echo.savePath, path.join(os.homedir(), "AE", "new thing"));
  assert.equal(created.echo.unsavedChanges, "discard");
  const saved = parse(await client.callTool({ name: "save-project", arguments: { filePath: "%USERPROFILE%/x.aep" } }));
  if (process.platform === "win32") {
    assert.equal(saved.echo.filePath, path.join(process.env.USERPROFILE, "x.aep"));
  }
  const open = await client.callTool({ name: "open-project", arguments: { filePath: "~/missing-project-12345.aep" } });
  assert.equal(open.isError, true);
});

test("object tools pass targets, references and enums through", async () => {
  const set = parse(await client.callTool({
    name: "set-attributes",
    arguments: { target: "layer", layerName: "Box", attributes: { blendingMode: "SCREEN", parent: { $layer: "Null 1" } } },
  }));
  assert.deepEqual(set.echo.attributes, { blendingMode: "SCREEN", parent: { $layer: "Null 1" } });
  assert.equal(set.echo.target, "layer");
  const call = parse(await client.callTool({
    name: "call-method",
    arguments: { target: "item", itemId: 4, method: "replace", args: [{ $file: "C:/x.mov" }], timeoutSeconds: 5 },
  }));
  assert.equal(call.echo.method, "replace");
  assert.equal(call.echo.timeoutSeconds, undefined, "the timeout stays on the server");
  const bad = await client.callTool({ name: "set-attributes", arguments: { target: "nonsense", attributes: {} } });
  assert.equal(bad.isError, true, "unknown targets are rejected by the schema");
  const layer = parse(await client.callTool({ name: "add-layer", arguments: { type: "camera", name: "Cam" } }));
  assert.equal(layer.echo.type, "camera");
});

test("bridge errors are reported with isError", async () => {
  const result = await client.callTool({ name: "delete-layer", arguments: { layerName: "Nope" } });
  assert.equal(result.isError, true);
  assert.match(parse(result).message, /not found/);
});

test("concurrent calls each get their own result", async () => {
  const names = ["A", "B", "C", "D", "E"];
  const results = await Promise.all(names.map((compName) => client.callTool({ name: "describe-comp", arguments: { compName } })));
  assert.deepEqual(results.map((r) => parse(r).echo.compName), names);
});

test("preview returns one PNG, or a contact sheet for several frames, and cleans up", async () => {
  const one = await client.callTool({ name: "preview", arguments: { times: [1], grid: true } });
  assert.ok(!one.isError, JSON.stringify(one));
  const image = one.content.find((c) => c.type === "image");
  assert.equal(image.mimeType, "image/png");
  assert.equal(decodePng(Buffer.from(image.data, "base64")).width, 320);
  const sheet = await client.callTool({ name: "preview", arguments: { range: { start: 0, end: 1, count: 4 } } });
  assert.ok(!sheet.isError, JSON.stringify(sheet));
  assert.equal(sheet.content.filter((c) => c.type === "image").length, 1);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(fs.readdirSync(bridgeDir).filter((f) => f.startsWith("frame-")), [], "rendered frames are cleaned up");
});

test("track follows a moving feature and sends the motion to the bridge", async () => {
  const result = await client.callTool({ name: "track", arguments: { points: [[100, 90]], patchSize: 30, apply: { mode: "null" } } });
  assert.ok(!result.isError, JSON.stringify(result));
  const data = parse(result);
  assert.equal(data.status, "success", JSON.stringify(data));
  assert.equal(data.frames, 30);
  const [endX, endY] = data.stats[0].end;
  const expectedX = 100 + 60 * (29 / 30);
  assert.ok(Math.abs(endX - expectedX) < 1.5 && Math.abs(endY - 90) < 1.5, `ended at ${endX},${endY}`);
  const sent = bridge.commands.filter((c) => c.command === "applyTrack").pop();
  assert.equal(sent.args.mode, "null");
  assert.equal(sent.args.tracks[0].samples.length, 30);
  assert.ok(result.content.some((c) => c.type === "image"), "check image");
});

test("expression presets are written as source and can be tested", async () => {
  const result = await client.callTool({ name: "expression", arguments: { layerName: "Box", path: "Transform/Position", preset: "wiggle", params: { frequency: 3, amplitude: 20 }, test: true, times: [0, 1] } });
  assert.ok(!result.isError, JSON.stringify(result));
  const data = parse(result);
  assert.equal(data.echo.expression, "wiggle(3, 20)");
  assert.deepEqual(data.echo.times, [0, 1]);
  const bad = await client.callTool({ name: "expression", arguments: { layerName: "Box", path: "Transform/Position", preset: "follow" } });
  assert.equal(bad.isError, true, "follow needs a layer");
});

test("set-comp-settings passes settings through", async () => {
  const result = await client.callTool({ name: "set-comp-settings", arguments: { compName: "Main", width: 1080, height: 1920, frameRate: 30 } });
  assert.ok(!result.isError, JSON.stringify(result));
  assert.equal(parse(result).echo.width, 1080);
});

test("get-subtitles reads a sidecar SRT for a layer and adds captions in its comp", async () => {
  fs.writeFileSync(path.join(bridgeDir, "clip.mp4"), "not really a video");
  fs.writeFileSync(path.join(bridgeDir, "clip.en.srt"), "1\n00:00:00,500 --> 00:00:02,000\nHello world\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond cue\n");
  const result = await client.callTool({ name: "get-subtitles", arguments: { layerName: "clip.mp4", apply: { mode: "captions" } } });
  assert.ok(!result.isError, JSON.stringify(result));
  const data = parse(result);
  assert.equal(data.source, "sidecar");
  assert.equal(data.cueCount, 2);
  assert.deepEqual(data.cues[0], [0.5, 2, "Hello world"]);
  assert.equal(data.applied.echo.layerId, 3);
  assert.equal(data.applied.echo.timeBase, "source");
  assert.equal(data.applied.echo.cues.length, 2);
});

test("get-subtitles needs a file or a layer", async () => {
  const result = await client.callTool({ name: "get-subtitles", arguments: {} });
  assert.equal(result.isError, true);
  const missing = await client.callTool({ name: "detect-beats", arguments: { filePath: path.join(bridgeDir, "nope.wav") } });
  assert.equal(missing.isError, true);
  assert.match(parse(missing).message, /not found/);
});

test("build-edit resolves paths and rejects missing files before reaching AE", async () => {
  const clip = path.join(bridgeDir, "a.mp4");
  fs.writeFileSync(clip, "x");
  const ok = await client.callTool({ name: "build-edit", arguments: { compName: "Edit", clips: [{ file: clip, in: 1, out: 2.5, transition: { type: "crossfade" } }], music: { file: clip, volume: -6 } } });
  assert.ok(!ok.isError, JSON.stringify(ok));
  const echo = parse(ok).echo;
  assert.equal(echo.clips[0].file, clip);
  assert.equal(echo.music.volume, -6);
  const bad = await client.callTool({ name: "build-edit", arguments: { compName: "Edit", clips: [{ file: path.join(bridgeDir, "missing.mp4") }] } });
  assert.equal(bad.isError, true);
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

test("analyze-video finds the cut in a generated video and returns one sheet", { skip: !hasFfmpeg && "ffmpeg not installed" }, async () => {
  const file = path.join(bridgeDir, "two-shots.mp4");
  const made = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=160x90:r=25:d=1", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=25:d=1", "-filter_complex", "[0:v][1:v]concat=n=2:v=1", "-pix_fmt", "yuv420p", file]);
  assert.equal(made.status, 0, String(made.stderr));
  const result = await client.callTool({ name: "analyze-video", arguments: { filePath: file, beats: false } });
  assert.ok(!result.isError, JSON.stringify(result));
  const images = result.content.filter((c) => c.type === "image");
  assert.equal(images.length, 1);
  assert.equal(images[0].mimeType, "image/jpeg");
  const data = parse(result);
  assert.equal(data.shots.length, 2);
  assert.ok(Math.abs(data.shots[1][1] - 1) < 0.05, JSON.stringify(data.shots));
  assert.equal(data.shots[1][3], "cut");
  const clips = await client.callTool({ name: "analyze-clips", arguments: { folderPath: bridgeDir } });
  assert.ok(!clips.isError, JSON.stringify(clips));
  assert.ok(parse(clips).clips.some((c) => c.file === "two-shots.mp4" && c.dur > 1.9));
});

test("search-footage explains when a folder has no index", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "ae-mcp-pack-"));
  try {
    const result = await client.callTool({ name: "search-footage", arguments: { folderPath: empty, query: "a dog" } });
    assert.equal(result.isError, true);
    assert.match(parse(result).message, /index-footage/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test("analyze-audio-waveform reports a missing file as an error", async () => {
  const result = await client.callTool({ name: "analyze-audio-waveform", arguments: { filePath: path.join(bridgeDir, "missing.wav") } });
  assert.equal(result.isError, true);
});

test("fails fast with a clear message when no bridge is running", async () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "ae-mcp-nobridge-"));
  const lonely = await startServer(emptyDir, { AE_MCP_PICKUP_TIMEOUT_MS: "400" });
  try {
    const started = Date.now();
    const result = await lonely.callTool({ name: "list-compositions", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(parse(result).message, /did not pick up/);
    assert.ok(Date.now() - started < 5000);
    const command = JSON.parse(fs.readFileSync(path.join(emptyDir, "ae_command.json"), "utf8"));
    assert.equal(command.status, "cancelled", "the unclaimed command is withdrawn");
  } finally {
    await lonely.close();
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("execute-script is only offered when enabled", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ae-mcp-raw-"));
  const enabled = await startServer(dir, { AE_MCP_ALLOW_RAW_SCRIPTS: "1" });
  try {
    const { tools } = await enabled.listTools();
    assert.ok(tools.some((t) => t.name === "execute-script"));
  } finally {
    await enabled.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
