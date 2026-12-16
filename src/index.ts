#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { execFile } from "child_process";
import { createHash, randomUUID } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { z } from "zod";
import {
  BRIDGE_DIR,
  BridgeError,
  RENDER_TIMEOUT_MS,
  ensureBridgeDir,
  readLastResult,
  sendCommand,
} from "./bridge.js";
import { collectPresetFiles, getDefaultPresetRoots, uniqueExistingDirs } from "./presets.js";
import { WavError, analyzeWav } from "./wav.js";
import { EXPRESSION_PRESETS, expressionPreset } from "./expressions.js";
import { type Rgba, contactSheet, decodePng, drawGrid, drawMarkers, drawRect, encodePng, resizeToWidth, toGray } from "./image.js";
import { type GrayFrame, trackPoints } from "./tracker.js";
import { type BeatInfo, analyseVideo, grabFrames, sheetJpeg, summarise, videoInfo } from "./video.js";
import { INDEX_VERSION, indexDir, loadIndex, loadVectors, rankShots, saveIndex, shotType, vectorFile } from "./footage.js";
import { type Cue, MediaError, SETUP_HINT, findPython, workerCall, type Segment, type Word, buildCues, extractAudio, extractSubtitleStream, findSidecars, formatSrt, parseSubtitles, probe, runHelper } from "./media.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERSION = "2.1.0";
const RAW_SCRIPTS_ENABLED = /^(1|true|yes)$/i.test(process.env.AE_MCP_ALLOW_RAW_SCRIPTS ?? "");
/** Largest preview image returned inline; bigger frames should be downsampled. */
const MAX_PREVIEW_BYTES = 4_500_000;

/** Sent once when the client connects, so tools don't repeat it. */
const INSTRUCTIONS = `Controls Adobe After Effects through a bridge running inside it. Every change is one undo step ("MCP: <command>").
Targets: compId|compName|compIndex (none = active comp); layerId|layerName|layerIndex.
Property paths: array from the layer down of matchNames, names or 1-based indexes, e.g. ["ADBE Transform Group","ADBE Position"], ["ADBE Effect Parade",1,"Blurriness"], or "Transform/Opacity". get-properties shows exact paths.
Values: numbers; arrays for multi-dimensional; colors [r,g,b] 0-1; paths {vertices,inTangents?,outTangents?,closed?}; Source Text "text" or {text,font,fontSize,fillColor,strokeColor,strokeWidth,tracking,leading,justification}; markers {comment,duration}.
Object targets (get/set-attributes, call-method): project, item(itemId|itemName|itemIndex), comp, layer, property(+path), footageSource, renderQueue, renderQueueItem(rqIndex), outputModule(rqIndex,omIndex), viewer, app(read).
References in values/args: {"$item":id|name} {"$comp":..} {"$layer":id|name} {"$property":path} {"$file":path} {"$folder":path} {"$enum":"BlendingMode.SCREEN"} {"$marker":{..}} {"$ease":{speed,influence}}. Enum attributes accept names ("SCREEN").
Scenepacks: index-footage once, then search-footage by description, dialogue or a reference frame (never watch long footage). Faces: track-faces.
Inspiration: analyze-video (reference) + analyze-clips (user's folder) -> plan a shot list -> build-edit in one call (prompt recreate-style).
Media: after import-footage, get-subtitles gives timed text (sidecar, embedded or local speech-to-text) and detect-beats gives tempo/beats for cutting to music.
Workflow: describe-comp to orient; get-selection for "this"; preview (or screenshot) to see results; batch for many steps; try-change to compare options. Image coordinates x scale = comp pixels.`;

const server = new McpServer({ name: "AfterEffectsServer", version: VERSION }, { instructions: INSTRUCTIONS });

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

type ToolExtra = {
  _meta?: { progressToken?: string | number };
  sendNotification: (notification: any) => Promise<void>;
};

/** Smaller results: round floats, drop null/undefined and empty arrays. Saves tokens on every call. */
function compact(value: unknown): unknown {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : Math.round(value * 1e4) / 1e4;
  }
  if (Array.isArray(value)) {
    return value.map(compact);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) {
        continue;
      }
      out[key] = compact(v);
    }
    return out;
  }
  return value;
}

function textResult(value: unknown, isError = false): CallToolResult {
  const text = typeof value === "string" ? value : JSON.stringify(compact(value));
  return isError ? { content: [{ type: "text", text }], isError: true } : { content: [{ type: "text", text }] };
}

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof BridgeError || error instanceof WavError || error instanceof MediaError ? error.message : String(error);
  return textResult({ status: "error", message }, true);
}

function progressReporter(command: string, extra?: ToolExtra) {
  const progressToken = extra?._meta?.progressToken;
  if (progressToken === undefined || !extra) {
    return undefined;
  }
  return async (elapsedMs: number, state: string) => {
    await extra.sendNotification({
      method: "notifications/progress",
      params: {
        progressToken,
        progress: Math.round(elapsedMs / 100) / 10,
        message: `${command}: ${state} (${Math.round(elapsedMs / 1000)} s)`,
      },
    });
  };
}

async function callBridge(
  command: string,
  args: Record<string, unknown>,
  extra?: ToolExtra,
  timeoutMs?: number,
): Promise<CallToolResult> {
  try {
    const result = await sendCommand(command, args, { timeoutMs, onProgress: progressReporter(command, extra) });
    return textResult(result.data, result.isError);
  } catch (error) {
    return errorResult(error);
  }
}

interface BridgeToolSpec<S extends z.ZodRawShape> {
  description: string;
  inputSchema: S;
  /** Name of the command in the bridge panel's dispatch table. */
  command: string;
  readOnly?: boolean;
  destructive?: boolean;
  idempotent?: boolean;
  timeoutMs?: (args: z.objectOutputType<S, z.ZodTypeAny>) => number | undefined;
  mapArgs?: (args: z.objectOutputType<S, z.ZodTypeAny>) => Record<string, unknown>;
}

/** Register a tool that forwards its arguments to one bridge command and waits for the result. */
function bridgeTool<S extends z.ZodRawShape>(name: string, spec: BridgeToolSpec<S>): void {
  server.registerTool(
    name,
    {
      description: spec.description,
      inputSchema: spec.inputSchema,
      annotations: {
        readOnlyHint: spec.readOnly ?? false,
        destructiveHint: spec.readOnly ? false : spec.destructive ?? false,
        idempotentHint: spec.readOnly ? true : spec.idempotent ?? false,
        openWorldHint: false,
      },
    },
    (async (args: z.objectOutputType<S, z.ZodTypeAny>, extra: ToolExtra) => {
      const payload = spec.mapArgs ? spec.mapArgs(args) : (args as Record<string, unknown>);
      return callBridge(spec.command, payload, extra, spec.timeoutMs?.(args));
    }) as any,
  );
}

// Addressing rules live in the server instructions (sent once), not in every tool.
const COMP_NOTE = "";

const compTarget = {
  compId: z.number().int().optional(),
  compName: z.string().optional(),
  compIndex: z.number().int().optional(),
};

const layerTarget = {
  layerId: z.number().int().optional(),
  layerName: z.string().optional(),
  layerIndex: z.number().int().optional(),
};

const vector = z.array(z.number());
const rgb01 = z.array(z.number().min(0).max(1)).length(3).describe("[r,g,b] 0-1");

const easeSpec = z.any().describe("{speed,influence} or one per dimension");

const keyframeOptions = z
  .object({
    easyEase: z.boolean().optional(),
    easyEaseInfluence: z.number().min(0.1).max(100).optional(),
    interpolationIn: z.enum(["linear", "bezier", "hold"]).optional(),
    interpolationOut: z.enum(["linear", "bezier", "hold"]).optional(),
    easeIn: easeSpec.optional(),
    easeOut: easeSpec.optional(),
    temporalContinuous: z.boolean().optional(),
    temporalAutoBezier: z.boolean().optional(),
    roving: z.boolean().optional(),
    spatialTangentsIn: vector.optional(),
    spatialTangentsOut: vector.optional(),
    spatialContinuous: z.boolean().optional(),
    spatialAutoBezier: z.boolean().optional(),
  })
  .optional()
  .describe("Easing/interpolation for the keys");

const effectTarget = {
  effectIndex: z.number().int().positive().optional(),
  effectName: z.string().optional(),
  effectMatchName: z.string().optional(),
};

const effectPropertyTarget = {
  propertyPath: z.array(z.union([z.string(), z.number().int().positive()])).optional().describe("Path inside the effect"),
  propertyName: z.string().optional(),
  propertyIndex: z.number().int().positive().optional(),
  keyframeIndex: z.number().int().positive().optional(),
};

const EFFECT_TEMPLATES = [
  "gaussian-blur",
  "directional-blur",
  "color-balance",
  "brightness-contrast",
  "curves",
  "glow",
  "drop-shadow",
  "cinematic-look",
  "text-pop",
] as const;

// ---------------------------------------------------------------------------
// Resources and prompts
// ---------------------------------------------------------------------------

server.registerResource(
  "compositions",
  "aftereffects://compositions",
  { title: "Compositions", description: "Compositions in the open After Effects project", mimeType: "application/json" },
  async (uri) => {
    let text: string;
    try {
      text = JSON.stringify((await sendCommand("listCompositions", {})).data);
    } catch (error) {
      text = JSON.stringify({ status: "error", message: String(error instanceof Error ? error.message : error) });
    }
    return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
  },
);

server.registerPrompt(
  "list-compositions",
  { description: "List compositions in the current After Effects project" },
  () => ({
    messages: [{ role: "user", content: { type: "text", text: "Please list all compositions in the current After Effects project." } }],
  }),
);

server.registerPrompt(
  "analyze-composition",
  {
    description: "Analyze a composition's settings and layers",
    argsSchema: { compositionName: z.string().describe("Name of the composition to analyze") },
  },
  (args) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `Please analyze the composition named "${args.compositionName}" in the current After Effects project. Provide details about its duration, frame rate, resolution, and layers.`,
        },
      },
    ],
  }),
);

server.registerPrompt(
  "create-composition",
  { description: "Create a new composition with specified settings" },
  () => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: "Please create a new composition with custom settings. You can specify parameters like name, width, height, frame rate, etc.",
        },
      },
    ],
  }),
);

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

const HELP_TEXT = `# After Effects MCP

Commands run in After Effects through the bridge, which starts with After Effects and runs them
automatically (Window > mcp-bridge-auto.jsx shows an optional log panel). Every tool waits for its own
result; you do not need get-results unless a tool reports a timeout.

Bridge folder: ${BRIDGE_DIR}

## Addressing
- Compositions: compId (stable), compName, or compIndex (project item index). With none, the active comp is used.
- Layers: layerId (stable, AE 22+), layerName, or layerIndex.
- Use list-compositions and describe-comp to find IDs.
- Each change is one undo step in After Effects, named "MCP: <command>".

## Reaching anything on a layer
- get-properties shows a layer's full property tree with paths; set-property, add-property and remove-property work on any path.
- get-keyframes / edit-keyframes read and change keyframes, easing and timing.
- get-selection tells you what the user has selected; run-menu-command runs any menu item.
- batch runs many steps in one call and one undo step.
- describe-comp gives a one-call overview of a composition; start there.
- try-change previews a change (before/after frames) and undoes it unless keep is true; undo steps back.
- copy-animation, save-animation, list-animations and apply-animation reuse motion between layers.
- Expression errors are reported by set-property, expression and find-expression-errors.

## Projects and files
- new-project, open-project, close-project and save-project manage projects; they never discard unsaved work unless told to (unsavedChanges).
- import-footage takes files, lists, whole folders or a dialog, from any path (~ and %VARS% work), into project folders.

## Anything else a person can do
- get-attributes / set-attributes read and change any object's settings (layers, comps, footage, project, Render Queue); enums by name.
- call-method runs any method of those objects (replace footage, duplicate comps, export MOGRTs, reduce project, ...).
- add-layer adds nulls, cameras, lights, text, shapes, solids, adjustment layers or footage.
- set-selection + run-menu-command reach menu-only features; list-fonts and get-render-queue help with text and output.

## Seeing your work
- preview renders frames (contact sheet for several; grid for coordinates); screenshot shows the AE window.

## 3D, expressions, tracking, roto and drawing
- set-comp-settings changes size, frame rate, duration, renderer, motion blur and more.
- setup-3d: renderer, 3D layers, camera with depth of field, camera moves, lights and shadows.
- expression: presets (wiggle, loop, follow, lookAt, counter, typewriter, ...) or your own source; test:true checks it first.
- track: find points with preview grid:true, then track them and apply to nulls, a property, a mask or a corner pin.
- roto-mask animates mask shapes over time; draw makes shape layers, paths and write-on strokes.
- Roto Brush, Paint and the built-in tracker panel cannot be scripted; use roto-mask, draw and track. Warp Stabilizer and
  3D Camera Tracker can be added with apply-effect (they analyse by themselves).

## Common effect matchNames
- Gaussian Blur: ADBE Gaussian Blur 2 · Directional Blur: ADBE Motion Blur · Radial Blur: ADBE Radial Blur
- Camera Lens Blur: ADBE Camera Lens Blur · Unsharp Mask: ADBE Unsharp Mask2
- Brightness & Contrast: ADBE Brightness & Contrast 2 · Curves: ADBE CurvesCustom · Levels: ADBE Pro Levels2
- Hue/Saturation: ADBE HUE SATURATION · Exposure: ADBE Exposure2 · Vibrance: ADBE Vibrance
- Glow: ADBE Glo2 · Drop Shadow: ADBE Drop Shadow · Fractal Noise: ADBE Fractal Noise · Fill: ADBE Fill
Use list-available-effects to search every effect installed (including third-party plugins).

## Effect templates (apply-effect-template)
${EFFECT_TEMPLATES.join(", ")}

## Scenepacks and faces
- index-footage once per folder, then search-footage by description, dialogue or similarTo a frame; never watch long footage frame by frame.
- track-faces finds faces automatically: nulls that follow faces, face masks, blur, or a 9:16 reframe that follows the speaker.
- Needs npm run setup-media (and -- --search for footage search).

## Recreating a reference edit
- analyze-video studies a reference locally (cuts, transitions, pacing, camera moves and easing, look, cuts on the beat) and returns one contact sheet with frames per shot.
- analyze-clips surveys the user's folder; build-edit assembles the whole edit in one call. The recreate-style prompt walks through it.

## Subtitles and beats
- get-subtitles: sidecar .srt/.vtt, embedded subtitle tracks, or local speech-to-text with word timings; writes an .srt and can add a caption layer or markers.
- detect-beats: tempo, beats, downbeats and onsets; can add markers to cut or animate on the beat.
- Speech-to-text and beats need the optional Python tools: npm run setup-media.

## Audio to markers
get-audio-info → analyze-audio-waveform (sourceFilePath) → add-markers-bulk (peakTimes).

## Raw ExtendScript
execute-script is ${RAW_SCRIPTS_ENABLED ? "enabled on the server" : "disabled. Set AE_MCP_ALLOW_RAW_SCRIPTS=1 in the MCP server environment to enable it"}.
It also needs "Allow raw ExtendScript" ticked in the bridge panel.

## Timeouts
AE_MCP_TIMEOUT_MS (default 60000), AE_MCP_PICKUP_TIMEOUT_MS (default 15000), AE_MCP_RENDER_TIMEOUT_MS (default 3600000).
`;

server.registerTool(
  "get-help",
  {
    description: "Usage notes and common matchNames.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => textResult(HELP_TEXT),
);


server.registerTool(
  "get-results",
  {
    description: "Last bridge result; only needed after a timeout (match _requestId).",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    try {
      return textResult(readLastResult());
    } catch (error) {
      return errorResult(error);
    }
  },
);

bridgeTool("check-bridge", {
  description: "Check AE and the bridge respond; versions.",
  inputSchema: {},
  command: "ping",
  readOnly: true,
});



// ---------------------------------------------------------------------------
// Project and compositions
// ---------------------------------------------------------------------------

bridgeTool("get-project-info", {
  description: "Project path, dirty state, items with IDs.",
  inputSchema: {
    maxItems: z.number().int().positive().max(5000).optional().describe("Maximum project items to list (default 200)."),
  },
  command: "getProjectInfo",
  readOnly: true,
});

bridgeTool("list-compositions", {
  description: "All comps: ID, size, duration, fps.",
  inputSchema: {},
  command: "listCompositions",
  readOnly: true,
});


bridgeTool("create-composition", {
  description: "New composition.",
  inputSchema: {
    name: z.string().describe("Name of the composition"),
    width: z.number().int().positive().describe("Width in pixels"),
    height: z.number().int().positive().describe("Height in pixels"),
    pixelAspect: z.number().positive().optional().describe("Pixel aspect ratio (default 1.0)"),
    duration: z.number().positive().optional().describe("Duration in seconds (default 10)"),
    frameRate: z.number().positive().optional().describe("Frame rate (default 30)"),
    backgroundColor: z
      .object({ r: z.number().int().min(0).max(255), g: z.number().int().min(0).max(255), b: z.number().int().min(0).max(255) })
      .optional()
      .describe("Background color (RGB 0-255)"),
  },
  command: "createComposition",
});

/** Accept paths as people type them: quotes, ~, %VAR% / $VAR, relative to the home folder. */
function resolveUserPath(input: string): string {
  let p = input.trim().replace(/^["']|["']$/g, "");
  p = p.replace(/%([^%]+)%/g, (whole, name) => process.env[name] ?? whole);
  p = p.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name) => process.env[name] ?? whole);
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) {
    p = path.join(os.homedir(), p.slice(1));
  }
  return path.isAbsolute(p) ? path.normalize(p) : path.resolve(os.homedir(), p);
}

const DIALOG_TIMEOUT_MS = 600_000;
const unsavedChanges = z
  .enum(["save", "discard"])
  .optional()
  .describe("What to do if the open project has unsaved changes. Without it, the tool refuses rather than lose work.");

server.registerTool(
  "import-footage",
  {
    description: "Import from any path (~ and %VARS% ok): filePath, filePaths, folderPath (recursive, extensions) or a dialog. Sequences, PSD/AI as comps (importAs), 3D models, project folders, add to comp.",
    inputSchema: {
      filePath: z.string().optional().describe("A file to import."),
      filePaths: z.array(z.string()).max(1000).optional().describe("Several files to import."),
      folderPath: z.string().optional().describe("Import every file in this folder."),
      recursive: z.boolean().optional().describe("Include subfolders of folderPath."),
      extensions: z.array(z.string()).optional().describe("Only these extensions from folderPath, e.g. ['mp4','mov','wav']."),
      useDialog: z.boolean().optional().describe("Let the user choose files in After Effects' open dialog."),
      sequence: z.boolean().optional().describe("Import as an image sequence (give the first frame, or a folder of frames)."),
      forceAlphabetical: z.boolean().optional().describe("Image sequences: use alphabetical order."),
      importAs: z
        .enum(["footage", "comp", "compCroppedLayers", "project"])
        .optional()
        .describe("Layered files (PSD, AI) as a composition, or an .aep as a nested project. Default: footage."),
      projectFolder: z.string().optional().describe("Project panel folder to put the items in, e.g. 'Footage/Shots'."),
      skipDuplicates: z.boolean().optional().describe("Reuse items already imported from the same file (default true)."),
      itemName: z.string().optional().describe("Rename the item (single file only)."),
      conformFrameRate: z.number().positive().optional().describe("Interpret footage at this frame rate."),
      loop: z.number().int().positive().optional().describe("Loop the footage this many times."),
      addToComp: z.boolean().optional().describe("Also add the imported items as layers to the target composition."),
      startTime: z.number().optional().describe("Start time in seconds for the first added layer."),
      sequenceInComp: z.boolean().optional().describe("Place added layers one after another instead of all at startTime."),
      ...compTarget,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const payload: Record<string, unknown> = { ...args };
      const missing: string[] = [];
      if (args.filePath) {
        payload.filePath = resolveUserPath(args.filePath);
        if (!fs.existsSync(payload.filePath as string)) missing.push(payload.filePath as string);
      }
      if (args.filePaths) {
        payload.filePaths = args.filePaths.map(resolveUserPath);
        missing.push(...(payload.filePaths as string[]).filter((p) => !fs.existsSync(p)));
      }
      if (args.folderPath) {
        payload.folderPath = resolveUserPath(args.folderPath);
        const folder = payload.folderPath as string;
        if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) missing.push(folder);
      }
      if (!args.filePath && !args.filePaths && !args.folderPath && !args.useDialog) {
        throw new BridgeError("Give filePath, filePaths, folderPath, or useDialog: true.");
      }
      // A missing single file or folder fails early. In a list, the files that exist are still imported and the rest reported.
      const listPaths = (payload.filePaths as string[] | undefined) ?? [];
      const listAllMissing = listPaths.length > 0 && listPaths.every((p) => missing.includes(p));
      const singleMissing = missing.some((p) => !listPaths.includes(p));
      if (singleMissing || (listAllMissing && !args.filePath && !args.folderPath && !args.useDialog)) {
        throw new BridgeError(`Not found: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? ` and ${missing.length - 10} more` : ""}`);
      }
      return await callBridge("importFootage", payload, extra as ToolExtra, args.useDialog ? DIALOG_TIMEOUT_MS : 300_000);
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  "save-project",
  {
    description: "Save in place, to filePath (folders created, .aep added, overwrite needs overwrite:true), or via dialog.",
    inputSchema: {
      filePath: z.string().optional().describe("Where to save, e.g. 'D:/Projects/Promo/promo_v2.aep'. Required if the project was never saved."),
      overwrite: z.boolean().optional().describe("Replace an existing file at filePath."),
      useDialog: z.boolean().optional().describe("Let the user choose the location in a Save dialog."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    const payload = { ...args, filePath: args.filePath ? resolveUserPath(args.filePath) : undefined };
    return callBridge("saveProject", payload, extra as ToolExtra, args.useDialog ? DIALOG_TIMEOUT_MS : 300_000);
  },
);

server.registerTool(
  "new-project",
  {
    description: "New empty project, optionally saved to savePath. unsavedChanges: save|discard if the open project is dirty.",
    inputSchema: {
      unsavedChanges,
      savePath: z.string().optional().describe("Save the new project here (folders are created, .aep added)."),
      overwrite: z.boolean().optional().describe("Replace an existing file at savePath."),
      bitsPerChannel: z.union([z.literal(8), z.literal(16), z.literal(32)]).optional().describe("Project color depth."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) =>
    callBridge("newProject", { ...args, savePath: args.savePath ? resolveUserPath(args.savePath) : undefined }, extra as ToolExtra, 300_000),
);

server.registerTool(
  "open-project",
  {
    description: "Open an .aep (path or dialog). unsavedChanges: save|discard if needed.",
    inputSchema: {
      filePath: z.string().optional().describe("Project to open. Paths may use ~ or %USERPROFILE%."),
      useDialog: z.boolean().optional().describe("Let the user choose the project in an Open dialog."),
      unsavedChanges,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const filePath = args.filePath ? resolveUserPath(args.filePath) : undefined;
      if (filePath && !fs.existsSync(filePath)) {
        throw new BridgeError(`Project not found: ${filePath}`);
      }
      if (!filePath && !args.useDialog) {
        throw new BridgeError("Give filePath or useDialog: true.");
      }
      return await callBridge("openProject", { ...args, filePath }, extra as ToolExtra, args.useDialog ? DIALOG_TIMEOUT_MS : 300_000);
    } catch (error) {
      return errorResult(error);
    }
  },
);

bridgeTool("close-project", {
  description: "Close the project. unsavedChanges: save|discard if needed.",
  inputSchema: { unsavedChanges },
  command: "closeProject",
  destructive: true,
});



bridgeTool("add-to-render-queue", {
  description: "Queue a comp with templates and output path; render:true renders now.",
  inputSchema: {
    ...compTarget,
    outputPath: z.string().optional().describe("Absolute output file path."),
    renderSettingsTemplate: z.string().optional().describe("Render Settings template name, e.g. 'Best Settings'."),
    outputModuleTemplate: z.string().optional().describe("Output Module template name, e.g. 'H.264 - Match Render Settings - 15 Mbps'."),
    render: z.boolean().optional().describe("Start rendering the whole queue now (default false)."),
  },
  command: "addToRenderQueue",
  timeoutMs: (args) => (args.render ? RENDER_TIMEOUT_MS : undefined),
});

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------





bridgeTool("set-layer-properties", {
  description: "Quick layer settings: position, scale, rotation, opacity, times, text.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    position: vector.optional().describe("Position [x, y] or [x, y, z]."),
    scale: vector.optional().describe("Scale in percent, [x, y] or [x, y, z]."),
    rotation: z.number().optional().describe("Rotation in degrees (Z rotation for 3D layers)."),
    opacity: z.number().min(0).max(100).optional().describe("Opacity 0-100."),
    startTime: z.number().optional().describe("Start time in seconds."),
    duration: z.number().positive().optional().describe("Duration in seconds from the start time."),
    text: z.string().optional().describe("Text content (text layers)."),
    fontFamily: z.string().optional().describe("PostScript font name (text layers)."),
    fontSize: z.number().positive().optional().describe("Font size (text layers)."),
    fillColor: rgb01.optional(),
  },
  command: "setLayerProperties",
  idempotent: true,
});



bridgeTool("center-layers", {
  description: "Center layers in the comp.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    selectedOnly: z.boolean().optional().describe("Center only the selected layers."),
    allLayers: z.boolean().optional().describe("Center all layers."),
  },
  command: "centerLayers",
  idempotent: true,
});


bridgeTool("duplicate-layer", {
  description: "Duplicate a layer.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    newName: z.string().optional().describe("Name for the duplicate."),
  },
  command: "duplicateLayer",
});

bridgeTool("delete-layer", {
  description: "Delete a layer.",
  inputSchema: { ...compTarget, ...layerTarget },
  command: "deleteLayer",
  destructive: true,
});

bridgeTool("move-layer", {
  description: "Move a layer to top, bottom, before or after another.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    position: z.enum(["top", "bottom", "before", "after"]).describe("Where to move the layer."),
    targetLayerId: z.number().int().positive().optional().describe("Reference layer ID for before/after."),
    targetLayerName: z.string().optional().describe("Reference layer name for before/after."),
    targetLayerIndex: z.number().int().positive().optional().describe("Reference layer index for before/after."),
  },
  command: "moveLayer",
});

bridgeTool("set-layer-parent", {
  description: "Parent or unparent a layer.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    parentLayerId: z.number().int().positive().optional().describe("Parent layer ID."),
    parentLayerName: z.string().optional().describe("Parent layer name."),
    parentLayerIndex: z.number().int().positive().optional().describe("Parent layer index."),
  },
  command: "setLayerParent",
  idempotent: true,
});

bridgeTool("precompose-layers", {
  description: "Precompose layers.",
  inputSchema: {
    ...compTarget,
    layerIndices: z.array(z.number().int().positive()).optional().describe("Layer indices to precompose."),
    layerNames: z.array(z.string()).optional().describe("Layer names to precompose."),
    layerIds: z.array(z.number().int().positive()).optional().describe("Layer IDs to precompose."),
    name: z.string().optional().describe("Name of the new composition."),
    moveAllAttributes: z
      .boolean()
      .optional()
      .describe("Move all attributes into the new comp (default true). false is only allowed for a single layer."),
  },
  command: "precomposeLayers",
});

// ---------------------------------------------------------------------------
// Effects and presets
// ---------------------------------------------------------------------------

bridgeTool("apply-effect", {
  description: "Add an effect by name or matchName, optionally with settings.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    effect: z.string().optional().describe("Effect matchName or display name."),
    effectMatchName: z.string().optional().describe("Effect matchName, e.g. 'ADBE Gaussian Blur 2'."),
    effectName: z.string().optional().describe("Effect display name, e.g. 'Gaussian Blur'."),
    presetPath: z.string().optional().describe("Absolute path of an .ffx preset to apply instead of an effect."),
    effectSettings: z.record(z.any()).optional().describe("Property values to set, e.g. { 'Blurriness': 25 }."),
  },
  command: "applyEffect",
});

bridgeTool("apply-effect-template", {
  description: "Apply a ready-made effect look.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    templateName: z.enum(EFFECT_TEMPLATES).describe("Template to apply."),
    customSettings: z.record(z.any()).optional().describe("Settings that override the template defaults."),
  },
  command: "applyEffectTemplate",
});

bridgeTool("list-layer-effects", {
  description: "Effects on a layer, with properties.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    includeProperties: z.boolean().optional().describe("Include effect property trees (default false)."),
    includeValues: z.boolean().optional().describe("Include current property values (default false)."),
    maxDepth: z.number().int().positive().max(8).optional().describe("Property recursion depth (default 2)."),
  },
  command: "listLayerEffects",
  readOnly: true,
});

bridgeTool("list-available-effects", {
  description: "Search installed effects (names, matchNames).",
  inputSchema: {
    query: z.string().optional().describe("Text to match in effect name, matchName or category."),
    includeObsolete: z.boolean().optional().describe("Include obsolete effects (default false)."),
    maxResults: z.number().int().positive().max(20000).optional().describe("Maximum results (default 5000)."),
  },
  command: "listAvailableEffects",
  readOnly: true,
});

bridgeTool("set-effect-property", {
  description: "Set an effect property: value, keyframe (timeInSeconds), expression, easing.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    ...effectTarget,
    ...effectPropertyTarget,
    value: z.any().optional().describe("Value to assign."),
    timeInSeconds: z.number().optional().describe("Set a keyframe at this time instead of a static value."),
    expressionString: z.string().optional().describe('Expression to set on the property ("" removes it).'),
    keyframeOptions,
  },
  command: "setEffectProperty",
  idempotent: true,
});


bridgeTool("remove-effect", {
  description: "Remove an effect.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    ...effectTarget,
    removeAll: z.boolean().optional().describe("Remove every effect on the layer."),
  },
  command: "removeLayerEffect",
  destructive: true,
});

bridgeTool("apply-preset", {
  description: "Apply an .ffx preset to a layer.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    presetPath: z.string().describe("Absolute path of the .ffx preset."),
  },
  command: "applyLayerPreset",
});

const presetSearchSchema = {
  presetRoots: z.array(z.string()).optional().describe("Folders to search. Defaults to the usual Adobe preset folders."),
  recursive: z.boolean().optional().describe("Search subfolders (default true)."),
  maxResults: z.number().int().positive().max(2000).optional().describe("Maximum presets to return."),
  maxDepth: z.number().int().positive().max(25).optional().describe("Maximum folder depth (default 10)."),
};

function presetSearch(
  params: { presetRoots?: string[]; recursive?: boolean; maxResults?: number; maxDepth?: number },
  defaultMax: number,
  query?: string,
): CallToolResult {
  try {
    const roots = uniqueExistingDirs(params.presetRoots?.length ? params.presetRoots : getDefaultPresetRoots());
    const recursive = params.recursive ?? true;
    const maxResults = params.maxResults ?? defaultMax;
    const presets = collectPresetFiles(roots, recursive, query, maxResults, params.maxDepth ?? 10);
    return textResult({
      status: "success",
      query: query ?? null,
      searchedRoots: roots,
      recursive,
      maxResults,
      resultCount: presets.length,
      presets,
    });
  } catch (error) {
    return errorResult(error);
  }
}

server.registerTool(
  "list-presets",
  {
    description: "List or search .ffx presets (default Adobe folders).",
    inputSchema: { query: z.string().optional().describe("Text in file name or path"), ...presetSearchSchema },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ query, ...params }) => presetSearch(params, query ? 200 : 500, query),
);


// ---------------------------------------------------------------------------
// Markers and audio
// ---------------------------------------------------------------------------

const markerFields = {
  comment: z.string().optional().describe("Marker comment."),
  duration: z.number().min(0).optional().describe("Duration in seconds (0 = point marker)."),
  chapter: z.string().optional().describe("Chapter name."),
  url: z.string().optional().describe("URL to open at the marker (web export)."),
  label: z.number().int().min(0).max(16).optional().describe("Label color index (0 = none, 1-16 = AE label colors)."),
};

bridgeTool("add-marker", {
  description: "Add a comp or layer marker.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    markerType: z.enum(["layer", "comp"]).optional().describe("'layer' (default) or 'comp'."),
    timeInSeconds: z.number().optional().describe("Marker time in seconds (default: current time)."),
    ...markerFields,
  },
  command: "addMarker",
});

bridgeTool("add-markers-bulk", {
  description: "Add many markers at once.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    markerType: z.enum(["layer", "comp"]).optional().describe("'layer' (default) or 'comp'."),
    markers: z
      .array(z.object({ timeInSeconds: z.number().describe("Marker time in seconds."), ...markerFields }))
      .min(1)
      .describe("Markers to add."),
  },
  command: "addMarkersFromArray",
});

bridgeTool("set-audio-levels", {
  description: "Set audio levels (dB), optionally keyframed.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    level: z.number().optional().describe("Level in dB for both channels (0 = unity, -6 ≈ half, -96 = silent)."),
    leftLevel: z.number().optional().describe("Left channel level in dB."),
    rightLevel: z.number().optional().describe("Right channel level in dB."),
    timeInSeconds: z.number().optional().describe("Set a keyframe at this time instead of a static value."),
  },
  command: "setLayerAudioLevels",
  idempotent: true,
});

bridgeTool("get-audio-info", {
  description: "Audio layer info and source file path.",
  inputSchema: { ...compTarget, ...layerTarget },
  command: "getLayerAudioInfo",
  readOnly: true,
});

server.registerTool(
  "analyze-audio-waveform",
  {
    description: "Analyze a WAV file: levels and peak times (for markers).",
    inputSchema: {
      filePath: z.string().describe("Absolute path of the WAV file."),
      numPoints: z.number().int().positive().max(100000).optional().describe("Number of amplitude points (default 200)."),
      threshold: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe("Peak threshold as a fraction of the loudest point (default 0.6). Lower finds more peaks."),
      minGapSeconds: z.number().min(0).optional().describe("Minimum time between peaks in seconds (default 3% of duration)."),
      includeWaveform: z.boolean().optional().describe("Include the per-point waveform (default true). Set false to only get peaks."),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ filePath, numPoints = 200, threshold, minGapSeconds, includeWaveform = true }) => {
    try {
      if (!fs.existsSync(filePath)) {
        return textResult({ status: "error", message: `File not found: ${filePath}` }, true);
      }
      const result = analyzeWav(filePath, { numPoints, threshold, minGapSeconds });
      return textResult({
        status: "success",
        filePath,
        duration: result.duration,
        sampleRate: result.format.sampleRate,
        channels: result.format.channels,
        bitsPerSample: result.format.bitsPerSample,
        encoding: result.format.encoding,
        numPoints,
        threshold: result.threshold,
        minGapSeconds: result.minGapSeconds,
        peakCount: result.peakTimes.length,
        peakTimes: result.peakTimes,
        ...(includeWaveform ? { waveformPoints: result.waveformPoints } : {}),
      });
    } catch (error) {
      return errorResult(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** saveFrameToPng can finish writing after the script returns, so wait for a complete PNG. */
async function waitForPng(filePath: string, timeoutMs: number): Promise<Buffer> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const data = fs.readFileSync(filePath);
      if (data.length > 12 && data.subarray(data.length - 8, data.length - 4).toString("ascii") === "IEND") {
        return data;
      }
    } catch {
      // Not written yet.
    }
    await sleep(100);
  }
  throw new BridgeError(`After Effects did not finish writing the preview image (${filePath}).`);
}


// ---------------------------------------------------------------------------
// Generic property access: anything on a layer, by path
// ---------------------------------------------------------------------------

const PATH_NOTE = "Property path (see instructions)";

const propertyPath = z
  .union([z.array(z.union([z.string(), z.number().int().positive()])).min(1), z.string().min(1)])
  .describe(PATH_NOTE);

const keyframeSpec = z
  .object({
    time: z.number().describe("Keyframe time in seconds (composition time)."),
    value: z.any().describe("Value at this keyframe."),
  })
  .passthrough()
  .describe("A keyframe; may also carry any keyframeOptions field (easyEase, easeIn, interpolationOut...) for this key only.");

const VALUE_NOTE = "";

bridgeTool("get-properties", {
  description: "A layer's property tree (paths, values, keys, expressions, errors). No path = 2 levels; drill in with path.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    path: propertyPath.optional().describe("Start at this group or property instead of the whole layer. " + PATH_NOTE),
    maxDepth: z.number().int().min(0).max(12).optional().describe("Levels to descend (default 2 for the layer, 4 under a path)."),
    includeValues: z.boolean().optional().describe("Include current values (default true)."),
    modifiedOnly: z.boolean().optional().describe("Only properties changed from their defaults, keyframed or with expressions."),
    maxProperties: z.number().int().positive().max(5000).optional().describe("Stop after this many entries (default 400)."),
  },
  command: "getProperties",
  readOnly: true,
});

bridgeTool("set-property", {
  description: "Set any layer property by path: value, keyframe at time, keyframes[] with easing, expression (errors reported), on/off, rename. Animated + no time = key at playhead.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    path: propertyPath,
    value: z.any().optional().describe("New value (see the tool description for formats)."),
    timeInSeconds: z.number().optional().describe("Set value as a keyframe at this time."),
    keyframes: z.array(keyframeSpec).optional().describe("Keyframes to set; each key's own easing fields override keyframeOptions."),
    keyframeOptions: keyframeOptions,
    removeAllKeyframes: z.boolean().optional().describe("Delete existing keyframes first (then value sets a static value)."),
    expression: z.string().optional().describe('Expression source; "" removes the expression.'),
    expressionEnabled: z.boolean().optional().describe("Turn the expression on or off without removing it."),
    enabled: z.boolean().optional().describe("Turn an effect, mask, shape item or layer style on or off."),
    newName: z.string().optional().describe("Rename an effect, mask, shape group or text animator."),
  },
  command: "setProperty",
});

bridgeTool("add-property", {
  description: "Add a property by matchName under parentPath: masks (ADBE Mask Atom in ADBE Mask Parade), shape groups/items (ADBE Vector Group, ADBE Vector Shape - Rect/Ellipse/Star/Group, Graphic - Fill/Stroke/G-Fill, Filter - Trim/Repeater/Offset), effects, text animators (ADBE Text Animator, ADBE Text Opacity, ADBE Text Selector).",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    parentPath: propertyPath.optional().describe("Group to add to; omit to add a top-level group to the layer. " + PATH_NOTE),
    matchName: z.string().describe("matchName of the property to add."),
    name: z.string().optional().describe("Name for the new property."),
  },
  command: "addProperty",
});

bridgeTool("remove-property", {
  description: "Delete an effect, mask, shape item, text animator, etc. by path.",
  inputSchema: { ...compTarget, ...layerTarget, path: propertyPath },
  command: "removeProperty",
  destructive: true,
});

bridgeTool("get-keyframes", {
  description: "A property's keys: time, value, interpolation, ease, tangents.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    path: propertyPath,
    fromTime: z.number().optional().describe("Only keyframes at or after this time."),
    toTime: z.number().optional().describe("Only keyframes at or before this time."),
    maxKeys: z.number().int().positive().max(5000).optional().describe("Maximum keyframes returned (default 500)."),
  },
  command: "getKeyframes",
  readOnly: true,
});

bridgeTool("edit-keyframes", {
  description: "Change existing keys (pick by keyIndices, fromTime/toTime, selectedOnly or all): remove, set value, easing (keyframeOptions), or retime (shiftSeconds, scaleTime).",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    path: propertyPath,
    keyIndices: z.array(z.number().int().positive()).optional().describe("1-based keyframe indexes."),
    fromTime: z.number().optional().describe("Keyframes at or after this time."),
    toTime: z.number().optional().describe("Keyframes at or before this time."),
    selectedOnly: z.boolean().optional().describe("Keyframes selected in the timeline."),
    all: z.boolean().optional().describe("Every keyframe on the property."),
    remove: z.boolean().optional().describe("Delete the chosen keyframes."),
    value: z.any().optional().describe("New value for the chosen keyframes."),
    keyframeOptions: keyframeOptions,
    shiftSeconds: z.number().optional().describe("Move the chosen keyframes by this many seconds."),
    scaleTime: z.number().positive().optional().describe("Stretch the spacing of the chosen keyframes by this factor."),
    scaleAnchorTime: z.number().optional().describe("Time that stays fixed when scaling (default: the first chosen keyframe)."),
  },
  command: "editKeyframes",
  destructive: true,
});

bridgeTool("get-selection", {
  description: "Active comp, playhead, work area, selected layers/properties/keys/items.",
  inputSchema: {},
  command: "getSelection",
  readOnly: true,
});

bridgeTool("run-menu-command", {
  description: "Run any menu command by its exact menu text (AE UI language) or ID, optionally after opening a comp, moving the playhead and selecting layers.",
  inputSchema: {
    ...compTarget,
    commandName: z.string().optional().describe("Menu text, e.g. 'Convert Expression to Keyframes'."),
    commandId: z.number().int().positive().optional().describe("Numeric command ID, if known."),
    selectLayerIds: z.array(z.number().int().positive()).optional().describe("Select these layers (by ID) first."),
    selectLayerNames: z.array(z.string()).optional().describe("Select these layers (by name) first."),
    selectLayerIndices: z.array(z.number().int().positive()).optional().describe("Select these layers (by index) first."),
    timeInSeconds: z.number().optional().describe("Move the playhead here first."),
  },
  command: "runMenuCommand",
  destructive: true,
});

bridgeTool("find-expression-errors", {
  description: "List failing expressions in a comp (or allComps).",
  inputSchema: {
    ...compTarget,
    allComps: z.boolean().optional().describe("Check every composition in the project."),
  },
  command: "findExpressionErrors",
  readOnly: true,
});

const BATCH_COMMANDS = [
  "getProperties", "setProperty", "addProperty", "removeProperty", "getKeyframes", "editKeyframes", "getSelection",
  "runMenuCommand", "findExpressionErrors", "getProjectInfo", "listCompositions", "getLayerInfo", "createComposition",
  "createTextLayer", "createShapeLayer", "createSolidLayer", "createAdjustmentLayer", "setLayerProperties",
  "setLayerKeyframe", "setLayerExpression", "applyEffect", "applyEffectTemplate", "listLayerEffects",
  "setEffectProperty", "setEffectKeyframe", "applyLayerPreset", "removeLayerEffect", "centerLayers", "addMarker",
  "addMarkersFromArray", "setLayerAudioLevels", "importFootage", "duplicateLayer", "deleteLayer", "moveLayer",
  "setLayerParent", "precomposeLayers", "getAttributes", "setAttributes", "callMethod", "addLayer", "setSelection",
  "importFootage", "describeComp", "copyAnimation", "applyAnimation",
] as const;

bridgeTool("batch", {
  description: "Run many commands in one call and one undo step. Steps {command, args}; command = camelCase bridge name (setProperty, addLayer, applyEffect, ...).",
  inputSchema: {
    commands: z
      .array(z.object({ command: z.enum(BATCH_COMMANDS), args: z.record(z.any()).optional() }))
      .min(1)
      .max(500),
    stopOnError: z.boolean().optional().describe("Stop at the first failing step (default true)."),
  },
  command: "batch",
  destructive: true,
});

// ---------------------------------------------------------------------------
// Overview, trial changes and the animation library
// ---------------------------------------------------------------------------

bridgeTool("describe-comp", {
  description: "Comp overview: settings, markers, and every layer (type, parent, timing, switches, effects, animated properties, expressions).",
  inputSchema: {
    ...compTarget,
    includeAnimation: z.boolean().optional().describe("List animated properties and expressions per layer (default true)."),
    maxLayers: z.number().int().positive().max(2000).optional().describe("Maximum layers listed (default 200)."),
  },
  command: "describeComp",
  readOnly: true,
});

const batchSteps = z
  .array(z.object({ command: z.enum(BATCH_COMMANDS), args: z.record(z.any()).optional() }))
  .min(1)
  .max(500)
  .describe("Steps as in the batch tool: { command, args }.");

const MAX_TRY_IMAGE_BYTES = 9_000_000;

server.registerTool(
  "try-change",
  {
    description: "Preview steps (batch format): renders frames before/after, then undoes unless keep:true.",
    inputSchema: {
      ...compTarget,
      commands: batchSteps,
      times: z.array(z.number().min(0)).min(1).max(6).optional().describe("Frame times to render (default: the playhead)."),
      compareBefore: z.boolean().optional().describe("Also return the frames before the change (default true)."),
      keep: z.boolean().optional().describe("Keep the change instead of undoing it (default false)."),
      stopOnError: z.boolean().optional().describe("Stop at the first failing step (default true)."),
      downsample: z.number().int().min(1).max(8).optional().describe("Resolution divisor; default fits about 960 px wide."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) => {
    ensureBridgeDir();
    const compareBefore = args.compareBefore !== false;
    const times: Array<number | undefined> = args.times ?? [undefined];
    const frames = times.map((time) => ({
      time,
      beforePath: compareBefore ? path.join(BRIDGE_DIR, `preview-${randomUUID()}.png`) : undefined,
      afterPath: path.join(BRIDGE_DIR, `preview-${randomUUID()}.png`),
    }));
    const files = frames.flatMap((f) => [f.beforePath, f.afterPath]).filter((p): p is string => !!p);
    const { times: _times, compareBefore: _compare, ...rest } = args;
    try {
      const result = await sendCommand("tryChange", { ...rest, frames }, {
        timeoutMs: 300_000,
        onProgress: progressReporter("tryChange", extra as ToolExtra),
      });
      const content: CallToolResult["content"] = [];
      let total = 0;
      let omitted = 0;
      const data = result.data as { renderedTimes?: number[] };
      const rendered = new Set(data.renderedTimes ?? []);
      for (const frame of frames) {
        for (const [label, file] of [["before", frame.beforePath], ["after", frame.afterPath]] as const) {
          if (!file || !fs.existsSync(file)) {
            continue;
          }
          if (label === "after" && frame.time !== undefined && rendered.size > 0 && !rendered.has(frame.time)) {
            continue;
          }
          const png = await waitForPng(file, 10_000);
          if (total + png.length > MAX_TRY_IMAGE_BYTES) {
            omitted++;
            continue;
          }
          total += png.length;
          content.push({ type: "text", text: `${label} @ ${frame.time ?? "playhead"}s` });
          content.push({ type: "image", data: png.toString("base64"), mimeType: "image/png" });
        }
      }
      const summary = omitted
        ? { ...(result.data as object), imagesOmitted: omitted, note: "Some images were left out to stay under the size limit; use fewer times or a higher downsample." }
        : result.data;
      content.unshift({ type: "text", text: JSON.stringify(summary) });
      return result.isError ? { content, isError: true } : { content };
    } catch (error) {
      return errorResult(error);
    } finally {
      for (const file of files) {
        fs.rm(file, { force: true }, () => {});
      }
    }
  },
);

bridgeTool("undo", {
  description: "Undo steps in AE (shares the user's undo stack).",
  inputSchema: {
    steps: z.number().int().min(1).max(50).optional().describe("Number of steps to undo (default 1)."),
  },
  command: "undo",
  destructive: true,
});

const ANIMATION_DIR = process.env.AE_MCP_ANIMATION_DIR || path.join(BRIDGE_DIR, "animations");

function animationFile(name: string): string {
  const safe = name.trim().replace(/[^\w\- ]+/g, "_").slice(0, 100);
  if (!safe) {
    throw new BridgeError("The animation name must contain letters or digits.");
  }
  return path.join(ANIMATION_DIR, `${safe}.json`);
}

const exportOptions = {
  paths: z
    .array(propertyPath)
    .optional()
    .describe("Only these properties or groups, e.g. [['ADBE Transform Group'], ['ADBE Effect Parade', 1]]. Default: the whole layer."),
  includeStatic: z
    .boolean()
    .optional()
    .describe("Also copy properties changed from their defaults without keyframes (copies the look, not only the motion)."),
  includeEffects: z
    .boolean()
    .optional()
    .describe("Copy every effect on the layer (default true). When false, only effects with copied animation are included."),
};

const applyOptions = {
  targetLayerIds: z.array(z.number().int().positive()).optional().describe("Target layers by ID."),
  targetLayerNames: z.array(z.string()).optional().describe("Target layers by name."),
  targetLayerIndices: z.array(z.number().int().positive()).optional().describe("Target layers by index."),
  useSelection: z.boolean().optional().describe("Use the selected layers when no target layers are given."),
  timing: z
    .enum(["relative", "absolute"])
    .optional()
    .describe("relative (default): keyframes keep their offset from the layer's in point; absolute: same comp times as the source."),
  timeOffset: z.number().optional().describe("Extra seconds added to every keyframe time, e.g. to stagger layers."),
  replaceKeyframes: z.boolean().optional().describe("Remove existing keyframes on those properties first (default true)."),
  addMissingEffects: z.boolean().optional().describe("Add effects the target lacks (default true)."),
};

bridgeTool("copy-animation", {
  description: "Copy keys (with easing), expressions and effects from the source layer to target layers, same or other comp.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    ...exportOptions,
    ...applyOptions,
    targetCompId: z.number().int().positive().optional().describe("Composition of the target layers (default: the source's)."),
    targetCompName: z.string().optional().describe("Composition of the target layers, by name."),
  },
  command: "copyAnimation",
});

server.registerTool(
  "save-animation",
  {
    description: "Save a layer's keys, easing, expressions and effects to the library by name.",
    inputSchema: {
      ...compTarget,
      ...layerTarget,
      ...exportOptions,
      name: z.string().min(1).describe("Library name, e.g. 'pop-in' or 'title bounce'."),
      description: z.string().optional().describe("What the animation does."),
      overwrite: z.boolean().optional().describe("Replace an existing animation with this name."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async ({ name, description, overwrite, ...args }, extra) => {
    try {
      const file = animationFile(name);
      if (fs.existsSync(file) && !overwrite) {
        throw new BridgeError(`An animation named '${name}' already exists. Pass overwrite: true to replace it.`);
      }
      const result = await sendCommand("exportAnimation", args, { onProgress: progressReporter("exportAnimation", extra as ToolExtra) });
      if (result.isError) {
        return textResult(result.data, true);
      }
      const animation = (result.data as { animation: Record<string, unknown> & { properties: unknown[]; effects: unknown[] } }).animation;
      if (animation.properties.length === 0 && animation.effects.length === 0) {
        throw new BridgeError("Nothing to save: the layer has no keyframes, expressions or effects. Try includeStatic: true.");
      }
      fs.mkdirSync(ANIMATION_DIR, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ ...animation, name, description, savedAt: new Date().toISOString() }, null, 2));
      return textResult({
        status: "success",
        name,
        file,
        properties: animation.properties.length,
        effects: animation.effects.length,
      });
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  "list-animations",
  {
    description: "Saved animations in the library.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    try {
      const entries = fs.existsSync(ANIMATION_DIR) ? fs.readdirSync(ANIMATION_DIR).filter((f) => f.endsWith(".json")) : [];
      const animations = entries.map((file) => {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(ANIMATION_DIR, file), "utf8"));
          return {
            name: data.name ?? path.basename(file, ".json"),
            description: data.description,
            source: data.source?.layer?.name,
            sourceType: data.source?.layerType,
            properties: data.properties?.length ?? 0,
            effects: (data.effects ?? []).map((e: { name: string }) => e.name),
            savedAt: data.savedAt,
          };
        } catch {
          return { name: path.basename(file, ".json"), error: "unreadable" };
        }
      });
      return textResult({ status: "success", folder: ANIMATION_DIR, animations });
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  "apply-animation",
  {
    description: "Apply a saved animation (list-animations) to layers.",
    inputSchema: {
      ...compTarget,
      ...layerTarget,
      ...applyOptions,
      name: z.string().min(1).describe("Name of the saved animation."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async ({ name, ...args }, extra) => {
    try {
      const file = animationFile(name);
      if (!fs.existsSync(file)) {
        throw new BridgeError(`No saved animation named '${name}'. Use list-animations to see what is available.`);
      }
      const animation = JSON.parse(fs.readFileSync(file, "utf8"));
      return await callBridge("applyAnimation", { ...args, animation }, extra as ToolExtra);
    } catch (error) {
      return errorResult(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Any object: attributes and methods
// ---------------------------------------------------------------------------

const OBJECT_TARGET_NOTE = "";

const objectTarget = {
  target: z
    .enum(["app", "project", "item", "comp", "layer", "property", "footageSource", "renderQueue", "renderQueueItem", "outputModule", "viewer"])
    .describe(OBJECT_TARGET_NOTE),
  ...compTarget,
  ...layerTarget,
  itemId: z.number().int().positive().optional().describe("Project item ID (item and footageSource targets)."),
  itemName: z.string().optional().describe("Project item name."),
  itemIndex: z.number().int().positive().optional().describe("Project item index."),
  path: propertyPath.optional().describe("Property path (property target)."),
  rqIndex: z.number().int().positive().optional().describe("Render Queue item index (from get-render-queue)."),
  omIndex: z.number().int().positive().optional().describe("Output module index (default 1)."),
};

const REFERENCE_NOTE = "";

bridgeTool("get-attributes", {
  description: "Read all attributes (enums by name) and methods of an AE object.",
  inputSchema: {
    ...objectTarget,
    names: z.array(z.string()).optional().describe("Only these attributes."),
    includeMethods: z.boolean().optional().describe("Include the list of methods (default true)."),
  },
  command: "getAttributes",
  readOnly: true,
});

bridgeTool("set-attributes", {
  description: "Set attributes on any AE object, e.g. layer {blendingMode:'SCREEN', threeDLayer:true, inPoint:1, parent:{$layer:'Null 1'}}, comp {width, frameRate, bgColor}, footageSource {conformFrameRate, alphaMode}. Returns before/after.",
  inputSchema: {
    ...objectTarget,
    attributes: z.record(z.any()).describe("Attribute names and new values."),
  },
  command: "setAttributes",
  idempotent: true,
});

server.registerTool(
  "call-method",
  {
    description: "Call a method on an AE object (get-attributes lists methods), e.g. item replace, comp duplicate, layer replaceSource, property addToMotionGraphicsTemplate, project reduceProject, outputModule applyTemplate, renderQueue queueInAME.",
    inputSchema: {
      ...objectTarget,
      method: z.string().describe("Method name."),
      args: z.array(z.any()).max(12).optional().describe("Arguments in order."),
      timeoutSeconds: z.number().int().positive().max(86_400).optional().describe("Wait this long for slow methods such as rendering (default 60)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async ({ timeoutSeconds, ...args }, extra) =>
    callBridge("callMethod", args, extra as ToolExtra, timeoutSeconds ? timeoutSeconds * 1000 : undefined),
);

bridgeTool("add-layer", {
  description: "Add a layer: null, camera, light, text, boxText, shape, solid, adjustment, or a project item.",
  inputSchema: {
    ...compTarget,
    type: z.enum(["null", "camera", "light", "text", "boxText", "shape", "solid", "adjustment", "item"]),
    name: z.string().optional(),
    text: z.string().optional().describe("Text for text and boxText layers."),
    boxSize: z.array(z.number()).length(2).optional().describe("Paragraph box [width, height] for boxText."),
    lightType: z.enum(["PARALLEL", "SPOT", "POINT", "AMBIENT", "ENVIRONMENT"]).optional().describe("Light type (light layers)."),
    color: z.array(z.number().min(0).max(1)).length(3).optional().describe("Solid color [r,g,b] 0-1."),
    width: z.number().int().positive().optional().describe("Solid width (default comp width)."),
    height: z.number().int().positive().optional().describe("Solid height (default comp height)."),
    itemId: z.number().int().positive().optional().describe("Project item to add (type item)."),
    itemName: z.string().optional().describe("Project item to add, by name (type item)."),
    duration: z.number().positive().optional().describe("Layer duration in seconds (null, solid, adjustment, item)."),
    startTime: z.number().optional().describe("Start time in seconds."),
    position: z.array(z.number()).min(2).max(3).optional().describe("Position [x,y] or [x,y,z]."),
    threeD: z.boolean().optional().describe("Make the layer 3D."),
    parentLayerId: z.number().int().positive().optional().describe("Parent layer ID."),
    parentLayerName: z.string().optional().describe("Parent layer name."),
    placeAbove: z.union([z.number().int().positive(), z.string()]).optional().describe("Put it above this layer (ID or name)."),
    placeBelow: z.union([z.number().int().positive(), z.string()]).optional().describe("Put it below this layer (ID or name)."),
  },
  command: "addLayer",
});

bridgeTool("set-selection", {
  description: "Open comp in viewer, move playhead, set work area, select layers/properties/keys/project items (for run-menu-command).",
  inputSchema: {
    ...compTarget,
    layers: z.array(z.union([z.number().int().positive(), z.string()])).optional().describe("Select these layers (IDs or names); others are deselected."),
    clearLayers: z.boolean().optional().describe("Deselect all layers."),
    properties: z
      .array(
        z.object({
          layerId: z.number().int().positive().optional(),
          layerName: z.string().optional(),
          layerIndex: z.number().int().positive().optional(),
          path: propertyPath,
          keyIndices: z.array(z.number().int().positive()).optional().describe("Also select these keyframes."),
        }),
      )
      .optional()
      .describe("Select these properties (and keyframes)."),
    timeInSeconds: z.number().optional().describe("Move the playhead."),
    workAreaStart: z.number().optional(),
    workAreaDuration: z.number().positive().optional(),
    openInViewer: z.boolean().optional().describe("Open the composition in the viewer (default true)."),
    projectItems: z.array(z.union([z.number().int().positive(), z.string()])).optional().describe("Select these project items (IDs or names)."),
  },
  command: "setSelection",
});

bridgeTool("list-fonts", {
  description: "Installed fonts (PostScript names for Source Text). AE 24+.",
  inputSchema: {
    search: z.string().optional().describe("Match family, style or PostScript name, e.g. 'Montserrat Bold'."),
    limit: z.number().int().positive().max(5000).optional().describe("Maximum fonts returned (default 200)."),
  },
  command: "listFonts",
  readOnly: true,
});

bridgeTool("get-render-queue", {
  description: "Render Queue items, status, outputs, templates.",
  inputSchema: {},
  command: "getRenderQueue",
  readOnly: true,
});

// ---------------------------------------------------------------------------
// Seeing: previews, contact sheets, grids, screenshots
// ---------------------------------------------------------------------------

type ImageContent = { type: "image"; data: string; mimeType: string };

interface RenderedFrames {
  compWidth: number;
  compHeight: number;
  frameRate: number;
  frames: Array<{ time: number; outputPath: string }>;
}

/** Render comp frames to PNG in the bridge folder and decode them. Files are removed afterwards. */
async function renderAndDecode(
  args: Record<string, unknown>,
  times: Array<number | undefined>,
  maxWidth: number,
  extra?: ToolExtra,
): Promise<{ info: RenderedFrames; images: Rgba[] }> {
  ensureBridgeDir();
  const frames = times.map((time) => ({ time, outputPath: path.join(BRIDGE_DIR, `frame-${randomUUID()}.png`) }));
  try {
    const result = await sendCommand("renderFrames", { ...args, frames, maxWidth }, {
      timeoutMs: 60_000 + frames.length * 10_000,
      onProgress: progressReporter("renderFrames", extra),
    });
    if (result.isError) {
      throw new BridgeError(String((result.data as { message?: string }).message ?? "Rendering failed."));
    }
    const info = result.data as unknown as RenderedFrames;
    const images: Rgba[] = [];
    for (const frame of info.frames) {
      images.push(decodePng(await waitForPng(frame.outputPath, 30_000)));
    }
    return { info, images };
  } finally {
    for (const frame of frames) {
      fs.rm(frame.outputPath, { force: true }, () => {});
    }
  }
}

function pngContent(image: Rgba): ImageContent {
  return { type: "image", data: encodePng(image).toString("base64"), mimeType: "image/png" };
}

function frameTimes(args: { times?: number[]; range?: { start: number; end: number; count: number } }): Array<number | undefined> {
  if (args.range) {
    const { start, end, count } = args.range;
    return Array.from({ length: count }, (_, i) => (count === 1 ? start : start + ((end - start) * i) / (count - 1)));
  }
  return args.times?.length ? args.times : [undefined];
}

server.registerTool(
  "preview",
  {
    description:
      "See the comp: renders frames (default: current frame). Several frames come back as one labelled contact sheet. " +
      "grid overlays comp-pixel coordinates; markers draws crosses at comp points; isolateLayers shows only those layers.",
    inputSchema: {
      ...compTarget,
      times: z.array(z.number().min(0)).max(16).optional().describe("Seconds"),
      range: z.object({ start: z.number().min(0), end: z.number().min(0), count: z.number().int().min(1).max(16) }).optional(),
      maxWidth: z.number().int().min(160).max(1920).optional().describe("Image width (default 960; sheet 1280)"),
      grid: z.union([z.boolean(), z.number().positive()]).optional().describe("true or spacing in comp px (100)"),
      markers: z.array(z.array(z.number()).length(2)).optional().describe("Comp points to mark"),
      isolateLayers: z.array(z.union([z.number(), z.string()])).optional().describe("Layer IDs or names"),
      sheet: z.boolean().optional().describe("Combine frames (default true)"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const times = frameTimes(args);
      const asSheet = times.length > 1 && args.sheet !== false;
      const columns = asSheet ? Math.ceil(Math.sqrt(times.length)) : 1;
      const frameWidth = asSheet ? Math.floor((args.maxWidth ?? 1280) / columns) : args.maxWidth ?? 960;
      const { times: _t, range: _r, maxWidth: _m, grid, markers, sheet: _s, ...rest } = args;
      const { info, images } = await renderAndDecode(rest, times, frameWidth, extra as ToolExtra);
      const prepared = images.map((image) => {
        const resized = resizeToWidth(image, frameWidth);
        const scale = info.compWidth / resized.width;
        if (grid) drawGrid(resized, typeof grid === "number" ? grid : 100, scale);
        if (markers?.length) drawMarkers(resized, markers as Array<[number, number]>, scale);
        return resized;
      });
      const scale = info.compWidth / prepared[0].width;
      const summary = {
        comp: { width: info.compWidth, height: info.compHeight, fps: info.frameRate },
        times: info.frames.map((f) => f.time),
        scale,
        note: scale !== 1 ? `comp px = image px x ${Math.round(scale * 1000) / 1000}` : undefined,
      };
      if (asSheet) {
        const sheetImage = contactSheet(
          prepared.map((image, i) => ({ image, label: `${(Math.round(info.frames[i].time * 100) / 100).toString()}s` })),
          columns,
        );
        return { content: [pngContent(sheetImage), { type: "text", text: JSON.stringify(compact(summary)) }] };
      }
      return {
        content: [...prepared.map(pngContent), { type: "text", text: JSON.stringify(compact(summary)) }],
      };
    } catch (error) {
      return errorResult(error);
    }
  },
);

const SCREENSHOT_PS = `
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
"@
$p = Get-Process -Name AfterFX -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($MODE -eq 'screen' -or -not $p) {
  if ($MODE -ne 'screen' -and -not $p) { Write-Error 'After Effects is not running.'; exit 2 }
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $g.Dispose()
} else {
  if ([W]::IsIconic($p.MainWindowHandle)) { Write-Error 'After Effects is minimized.'; exit 3 }
  $r = New-Object W+R; [void][W]::GetWindowRect($p.MainWindowHandle, [ref]$r)
  $bmp = New-Object System.Drawing.Bitmap ($r.Rt - $r.L), ($r.B - $r.T)
  $g = [System.Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
  $ok = [W]::PrintWindow($p.MainWindowHandle, $dc, 2); $g.ReleaseHdc($dc); $g.Dispose()
  if (-not $ok) { $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size); $g.Dispose() }
}
$w = [Math]::Min($MAXW, $bmp.Width); $h = [int]($bmp.Height * $w / $bmp.Width)
$out = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($out); $g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($bmp, 0, 0, $w, $h); $g.Dispose()
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ps = New-Object System.Drawing.Imaging.EncoderParameters 1
$ps.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]72)
$out.Save($OUT, $enc, $ps)
`;

function runFile(command: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true }, (error, _stdout, stderr) =>
      error ? reject(new BridgeError((stderr || error.message).trim().split("\n")[0])) : resolve(),
    );
  });
}

server.registerTool(
  "screenshot",
  {
    description:
      "Screenshot of the After Effects window (panels, timeline, viewer) or the whole screen, as JPEG. Read-only; never clicks.",
    inputSchema: {
      area: z.enum(["window", "screen"]).optional().describe("Default window"),
      maxWidth: z.number().int().min(320).max(2560).optional().describe("Default 1280"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ area, maxWidth }) => {
    const out = path.join(os.tmpdir(), `ae-mcp-shot-${randomUUID()}.jpg`);
    const width = maxWidth ?? 1280;
    try {
      if (process.platform === "win32") {
        const script =
          `$MODE='${area ?? "window"}'; $MAXW=${width}; $OUT='${out.replace(/'/g, "''")}';\n` +
          "Add-Type -AssemblyName System.Windows.Forms\n" +
          SCREENSHOT_PS;
        const encoded = Buffer.from(script, "utf16le").toString("base64");
        await runFile("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], 30_000);
      } else if (process.platform === "darwin") {
        await runFile("screencapture", ["-x", "-t", "jpg", out], 30_000);
        await runFile("sips", ["-Z", String(width), out], 30_000);
      } else {
        throw new BridgeError("Screenshots are supported on Windows and macOS.");
      }
      const data = fs.readFileSync(out);
      return { content: [{ type: "image", data: data.toString("base64"), mimeType: "image/jpeg" }] };
    } catch (error) {
      return errorResult(error);
    } finally {
      fs.rm(out, { force: true }, () => {});
    }
  },
);

// ---------------------------------------------------------------------------
// Comp settings and 3D
// ---------------------------------------------------------------------------

bridgeTool("set-comp-settings", {
  description:
    "Change composition settings: name, size (content stays centred unless anchor:'topLeft'), pixel aspect, frame rate, duration, " +
    "background, work area, start timecode, renderer (classic|advanced|cinema4d), motion blur (shutter angle/phase, samples), resolution.",
  inputSchema: {
    ...compTarget,
    name: z.string().optional(),
    width: z.number().int().min(4).max(30000).optional(),
    height: z.number().int().min(4).max(30000).optional(),
    anchor: z.enum(["center", "topLeft"]).optional(),
    pixelAspect: z.number().positive().optional(),
    frameRate: z.number().positive().optional(),
    duration: z.number().positive().optional(),
    bgColor: rgb01.optional(),
    workAreaStart: z.number().min(0).optional(),
    workAreaDuration: z.number().positive().optional(),
    displayStartTime: z.number().optional(),
    renderer: z.string().optional(),
    motionBlur: z.boolean().optional(),
    shutterAngle: z.number().min(0).max(720).optional(),
    shutterPhase: z.number().min(-360).max(360).optional(),
    motionBlurSamplesPerFrame: z.number().int().min(2).max(64).optional(),
    motionBlurAdaptiveSampleLimit: z.number().int().min(16).max(256).optional(),
    frameBlending: z.boolean().optional(),
    resolutionFactor: z.union([z.number().int().min(1).max(8), z.array(z.number().int()).length(2)]).optional(),
    preserveNestedFrameRate: z.boolean().optional(),
    preserveNestedResolution: z.boolean().optional(),
    hideShyLayers: z.boolean().optional(),
  },
  command: "setCompSettings",
  idempotent: true,
});

const layerRefs = z.union([z.literal("all"), z.array(z.union([z.number(), z.string()]))]);

bridgeTool("setup-3d", {
  description:
    "3D in one call: renderer, make layers 3D, shadow casters, a camera (focal length, depth of field, focus on a layer), " +
    "a camera move (orbit, dolly, pushIn, truck, pedestal) and lights. Anything else: set-property / set-attributes.",
  inputSchema: {
    ...compTarget,
    renderer: z.string().optional().describe("classic | advanced | cinema4d"),
    make3d: layerRefs.optional(),
    castShadows: layerRefs.optional(),
    camera: z
      .object({
        name: z.string().optional(),
        focalLength: z.number().positive().optional().describe("mm (default 50)"),
        zoom: z.number().positive().optional(),
        position: vector.optional(),
        pointOfInterest: vector.optional(),
        oneNode: z.boolean().optional(),
        orientation: vector.optional(),
        depthOfField: z.boolean().optional(),
        focusLayer: z.union([z.number(), z.string()]).optional().describe("Keep this layer in focus"),
        focusDistance: z.number().optional(),
        aperture: z.number().optional(),
        blurLevel: z.number().optional(),
      })
      .optional(),
    cameraMove: z
      .object({
        type: z.enum(["orbit", "dolly", "pushIn", "truck", "pedestal"]),
        amount: z.number().optional().describe("Degrees (orbit) or pixels"),
        startTime: z.number().optional(),
        duration: z.number().positive().optional(),
        ease: z.boolean().optional(),
        cameraLayer: z.union([z.number(), z.string()]).optional(),
      })
      .optional(),
    lights: z
      .array(
        z.object({
          type: z.enum(["PARALLEL", "SPOT", "POINT", "AMBIENT", "ENVIRONMENT"]).optional(),
          name: z.string().optional(),
          color: rgb01.optional(),
          intensity: z.number().optional(),
          position: vector.optional(),
          pointOfInterest: vector.optional(),
          coneAngle: z.number().optional(),
          coneFeather: z.number().optional(),
          castsShadows: z.boolean().optional(),
          shadowDarkness: z.number().optional(),
          shadowDiffusion: z.number().optional(),
        }),
      )
      .optional(),
  },
  command: "setup3d",
});

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

server.registerTool(
  "expression",
  {
    description:
      "Write expressions: a preset (wiggle, loop, bounce, spin, oscillate, follow, lookAt, link, typewriter, counter, audio, random, smooth) " +
      "or your own source. test:true evaluates at times and reports values/errors without keeping it. 'audio' needs Convert Audio to Keyframes first.",
    inputSchema: {
      ...compTarget,
      ...layerTarget,
      path: propertyPath,
      preset: z.enum(EXPRESSION_PRESETS).optional(),
      params: z.record(z.any()).optional().describe("Preset options, e.g. {frequency, amplitude}, {layer, delayFrames}"),
      expression: z.string().optional().describe("Source (instead of a preset)"),
      test: z.boolean().optional(),
      times: z.array(z.number()).max(50).optional().describe("Sample times"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async ({ preset, params, expression, test, times, ...target }, extra) => {
    try {
      const source = expression ?? (preset ? expressionPreset(preset, params ?? {}) : undefined);
      if (source === undefined) throw new BridgeError("Give a preset or an expression.");
      if (test) {
        return await callBridge("testExpression", { ...target, expression: source, times }, extra as ToolExtra);
      }
      const set = await sendCommand("setProperty", { ...target, expression: source }, { onProgress: progressReporter("setProperty", extra as ToolExtra) });
      const data = { ...(set.data as object), expressionSource: source };
      if (set.isError || !times?.length) return textResult(data, set.isError);
      const sampled = await sendCommand("testExpression", { ...target, expression: source, times, keep: true });
      return textResult({ ...data, samples: (sampled.data as { samples?: unknown }).samples }, set.isError);
    } catch (error) {
      return errorResult(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Drawing and rotoscoping
// ---------------------------------------------------------------------------

const point2 = z.array(z.number()).length(2);

bridgeTool("draw", {
  description:
    "Draw on a shape layer in comp pixels (matches preview images): paths (points, smooth curves, closed), lines, rects, ellipses, stars, polygons " +
    "with fill/stroke. writeOn animates the drawing. Without a layer a new 'Drawing' layer is made.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    name: z.string().optional(),
    startTime: z.number().optional(),
    shapes: z
      .array(
        z.object({
          type: z.enum(["path", "line", "rect", "ellipse", "star", "polygon"]).optional(),
          name: z.string().optional(),
          points: z.union([z.array(point2), z.number()]).optional().describe("Path points, or star/polygon point count"),
          smooth: z.boolean().optional(),
          closed: z.boolean().optional(),
          center: point2.optional(),
          size: point2.optional(),
          radius: z.number().optional(),
          innerRadius: z.number().optional(),
          roundness: z.number().optional(),
          rotation: z.number().optional(),
          fill: rgb01.nullable().optional(),
          fillOpacity: z.number().optional(),
          stroke: rgb01.nullable().optional(),
          strokeWidth: z.number().optional(),
          strokeOpacity: z.number().optional(),
          lineCap: z.enum(["butt", "round", "projecting"]).optional(),
          lineJoin: z.enum(["miter", "round", "bevel"]).optional(),
        }),
      )
      .min(1),
    writeOn: z.union([z.boolean(), z.object({ startTime: z.number().optional(), duration: z.number().optional(), ease: z.boolean().optional() })]).optional(),
  },
  command: "drawShapes",
});

bridgeTool("roto-mask", {
  description:
    "Rotoscope with masks: keyframe a mask outline from points in comp pixels (from preview with grid), converted to the layer's space. " +
    "Keep the same point count and start point on every key. Sets mode, feather, expansion, inversion.",
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    maskName: z.string().optional().describe("Existing or new mask"),
    maskIndex: z.number().int().optional(),
    keyframes: z.array(z.object({ time: z.number().optional(), points: z.array(point2).min(3), smooth: z.boolean().optional() })).min(1),
    smooth: z.boolean().optional().describe("Curved outline (default true)"),
    space: z.enum(["comp", "layer"]).optional(),
    mode: z.enum(["add", "subtract", "intersect", "lighten", "darken", "difference", "none"]).optional(),
    feather: z.union([z.number(), point2]).optional(),
    expansion: z.number().optional(),
    opacity: z.number().optional(),
    inverted: z.boolean().optional(),
    replaceKeyframes: z.boolean().optional(),
    keyframeSingle: z.boolean().optional().describe("Keyframe even a single shape"),
  },
  command: "rotoMask",
});

// ---------------------------------------------------------------------------
// Motion tracking
// ---------------------------------------------------------------------------

server.registerTool(
  "track",
  {
    description:
      "Track points (comp pixels, e.g. from preview with grid) through frames and apply the motion: null per point, transform " +
      "(2 points: position+rotation+scale), property (e.g. a layer's position), mask (move a mask: roto), cornerPin (4 points: screen replacement), " +
      "or none. Returns confidence and a check image. For stabilizing or 3D camera solves, apply-effect Warp Stabilizer / 3D Camera Tracker.",
    inputSchema: {
      ...compTarget,
      points: z.array(point2).min(1).max(8),
      startTime: z.number().optional().describe("Default: playhead"),
      endTime: z.number().optional().describe("Default: work area end; earlier than start = backwards"),
      stepFrames: z.number().int().min(1).max(10).optional(),
      patchSize: z.number().min(8).max(200).optional().describe("Feature size in comp px (default 24)"),
      searchRadius: z.number().min(4).max(400).optional().describe("Max movement per step in comp px (default 48)"),
      minConfidence: z.number().min(0).max(1).optional(),
      isolateLayers: z.array(z.union([z.number(), z.string()])).optional().describe("Track only these layers' pixels"),
      maxWidth: z.number().int().min(320).max(3840).optional().describe("Analysis width (default 1280)"),
      apply: z
        .object({
          mode: z.enum(["null", "transform", "property", "mask", "cornerPin", "none"]),
          layerId: z.number().optional(),
          layerName: z.string().optional(),
          path: propertyPath.optional(),
          relative: z.boolean().optional().describe("property: add movement to the current value"),
          maskIndex: z.number().optional(),
          maskName: z.string().optional(),
          name: z.string().optional(),
        })
        .optional()
        .describe("Default {mode:'null'}"),
      includeSamples: z.boolean().optional(),
      checkImage: z.boolean().optional().describe("Default true"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const compArgs = { compId: args.compId, compName: args.compName, compIndex: args.compIndex };
      const attrs = await sendCommand("getAttributes", {
        ...compArgs,
        target: "comp",
        names: ["frameRate", "duration", "time", "workAreaStart", "workAreaDuration", "width"],
        includeMethods: false,
      });
      if (attrs.isError) return textResult(attrs.data, true);
      const c = (attrs.data as { attributes: Record<string, number> }).attributes;
      const fd = 1 / c.frameRate;
      const start = args.startTime ?? c.time;
      const workEnd = c.workAreaStart + c.workAreaDuration;
      const end = args.endTime ?? (workEnd > start + fd ? workEnd - fd : c.duration - fd);
      const step = (args.stepFrames ?? 1) * fd * (end < start ? -1 : 1);
      const count = Math.floor(Math.abs(end - start) / Math.abs(step) + 1e-6) + 1;
      if (count < 2) throw new BridgeError("The time range covers less than two frames.");
      if (count > 900) throw new BridgeError(`That is ${count} frames; track a shorter range or raise stepFrames.`);
      const times = Array.from({ length: count }, (_, i) => Math.round((start + i * step) / fd) * fd);

      const { info, images } = await renderAndDecode(
        { ...compArgs, isolateLayers: args.isolateLayers },
        times,
        args.maxWidth ?? 1280,
        extra as ToolExtra,
      );
      const scale = info.compWidth / images[0].width;
      const gray: GrayFrame[] = images.map((im) => ({ width: im.width, height: im.height, data: toGray(im) }));
      const starts = args.points.map(([x, y]) => [x / scale, y / scale] as [number, number]);
      const samples = trackPoints(gray, starts, {
        patchRadius: Math.max(4, Math.round((args.patchSize ?? 24) / 2 / scale)),
        searchRadius: Math.max(4, Math.round((args.searchRadius ?? 48) / scale)),
        minConfidence: args.minConfidence ?? 0.6,
      });
      const tracks = samples.map((list, i) => ({
        name: args.apply?.name && samples.length === 1 ? args.apply.name : `Track Point ${i + 1}`,
        samples: list.map((s, f) => [info.frames[f].time, s.x * scale, s.y * scale]),
      }));
      const stats = samples.map((list, i) => {
        const conf = list.slice(1).map((s) => s.confidence);
        const lost = list.map((s, f) => (s.lost ? info.frames[f].time : null)).filter((t): t is number => t !== null);
        return {
          point: i + 1,
          start: args.points[i],
          end: [list[list.length - 1].x * scale, list[list.length - 1].y * scale],
          meanConfidence: conf.reduce((a, b) => a + b, 0) / Math.max(1, conf.length),
          minConfidence: Math.min(...conf),
          lostFrames: lost.length,
          firstLostAt: lost[0],
        };
      });

      const mode = args.apply?.mode ?? "null";
      let applied: unknown;
      if (mode !== "none") {
        const { mode: _m, ...applyRest } = args.apply ?? { mode: "null" };
        const res = await sendCommand("applyTrack", { ...compArgs, ...applyRest, mode, tracks });
        if (res.isError) return textResult({ status: "error", stats, applyError: res.data }, true);
        applied = res.data;
      }

      const content: CallToolResult["content"] = [];
      if (args.checkImage !== false) {
        const picks = Array.from(new Set([0, Math.floor((images.length - 1) / 3), Math.floor((2 * (images.length - 1)) / 3), images.length - 1]));
        const frames = picks.map((f) => {
          const small = resizeToWidth(images[f], 480);
          const s2 = info.compWidth / small.width;
          drawMarkers(small, samples.map((list) => [list[f].x * scale, list[f].y * scale] as [number, number]), s2);
          return { image: small, label: `${Math.round(info.frames[f].time * 100) / 100}s` };
        });
        content.push(pngContent(contactSheet(frames, 2)));
      }
      const summary = {
        status: stats.some((s) => s.lostFrames > 0) ? "partial" : "success",
        frames: images.length,
        from: times[0],
        to: times[times.length - 1],
        stats,
        applied,
        samples: args.includeSamples ? tracks : undefined,
        note: stats.some((s) => s.lostFrames > 0)
          ? "Some frames fell below minConfidence (kept on predicted motion). Try a bigger patchSize, a distinctive feature, or track that section separately."
          : undefined,
      };
      content.push({ type: "text", text: JSON.stringify(compact(summary)) });
      return { content };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Subtitles and beats
// ---------------------------------------------------------------------------

const mediaSource = {
  filePath: z.string().optional().describe("Media file; or give a footage layer / itemId"),
  ...compTarget,
  ...layerTarget,
  itemId: z.number().int().optional(),
  itemName: z.string().optional(),
};

interface MediaInfo {
  filePath: string;
  layer?: { id: number; name: string; startTime: number; stretch: number };
  comp?: { id: number; name: string };
}

/** The media file: a path, or the source of a footage layer or project item (asks After Effects). */
async function resolveMedia(args: Record<string, unknown>): Promise<MediaInfo> {
  if (typeof args.filePath === "string") {
    const filePath = resolveUserPath(args.filePath);
    if (!fs.existsSync(filePath)) throw new MediaError(`File not found: ${filePath}`);
    return { filePath };
  }
  const has = (k: string) => args[k] !== undefined;
  if (!["layerId", "layerName", "layerIndex", "itemId", "itemName"].some(has)) {
    throw new MediaError("Give filePath, a footage layer (layerId/layerName) or itemId/itemName.");
  }
  const res = await sendCommand("getMediaSource", args);
  if (res.isError) throw new MediaError(String((res.data as { message?: string }).message ?? "Could not find the media."));
  const info = res.data as unknown as MediaInfo;
  if (!fs.existsSync(info.filePath)) throw new MediaError(`The footage file is missing: ${info.filePath}`);
  return info;
}

/** Where AE should put markers/captions: the layer the media came from, or the given/active comp. */
function placement(args: Record<string, unknown>, media: MediaInfo): Record<string, unknown> {
  if (media.layer && media.comp) return { compId: media.comp.id, layerId: media.layer.id, timeBase: "source" };
  return { compId: args.compId, compName: args.compName, compIndex: args.compIndex, timeBase: "comp" };
}

function helperProgress(extra: ToolExtra | undefined, label: string) {
  const token = extra?._meta?.progressToken;
  if (token === undefined || !extra) return undefined;
  let last = 0;
  return (p: { done?: number; total?: number; message?: string }) => {
    const now = Date.now();
    if (now - last < 1000) return;
    last = now;
    void extra
      .sendNotification({
        method: "notifications/progress",
        params: { progressToken: token, progress: p.done ?? 0, total: p.total, message: `${label}: ${p.message ?? ""}` },
      })
      .catch(() => {});
  };
}

function tempWav(): string {
  ensureBridgeDir();
  return path.join(BRIDGE_DIR, `audio-${randomUUID()}.wav`);
}

/** Next to the media if that folder is writable, else in the bridge folder. */
function subtitleOutPath(media: string, suffix: string): string {
  const name = `${path.basename(media, path.extname(media))}${suffix}.srt`;
  const beside = path.join(path.dirname(media), name);
  try {
    fs.accessSync(path.dirname(media), fs.constants.W_OK);
    return beside;
  } catch {
    ensureBridgeDir();
    fs.mkdirSync(path.join(BRIDGE_DIR, "subtitles"), { recursive: true });
    return path.join(BRIDGE_DIR, "subtitles", name);
  }
}

const captionStyle = z
  .object({
    font: z.string().optional().describe("PostScript name (list-fonts)"),
    fontSize: z.number().positive().optional(),
    fillColor: rgb01.optional(),
    strokeColor: rgb01.optional(),
    strokeWidth: z.number().min(0).optional(),
    tracking: z.number().optional(),
    position: z.array(z.number()).length(2).optional().describe("Bottom-centre of the text, comp px"),
    bottomMargin: z.number().min(0).max(0.5).optional().describe("Fraction of comp height (0.08)"),
  })
  .optional();

server.registerTool(
  "get-subtitles",
  {
    description:
      "Subtitles (SRT) for a video or audio file or footage layer: uses a sidecar .srt/.vtt, else embedded subtitle tracks, else transcribes " +
      "speech locally (faster-whisper, word timings, GPU if available). Writes the .srt and can add captions (text layer) or markers in AE at the right comp times.",
    inputSchema: {
      ...mediaSource,
      source: z.enum(["auto", "sidecar", "embedded", "transcribe"]).optional().describe("Default auto"),
      stream: z.number().int().optional().describe("Embedded stream index (from a previous result)"),
      language: z.string().optional().describe("e.g. en; default: detect"),
      translate: z.boolean().optional().describe("Transcribe into English"),
      model: z.string().optional().describe("tiny|small|medium|large-v3|turbo|distil-large-v3 (default large-v3 on GPU, small on CPU)"),
      prompt: z.string().optional().describe("Names/terms to spell right"),
      start: z.number().min(0).optional().describe("Source seconds"),
      end: z.number().positive().optional(),
      maxCharsPerLine: z.number().int().min(10).max(80).optional(),
      maxLines: z.number().int().min(1).max(3).optional(),
      wordsPerCue: z.number().int().min(1).max(10).optional().describe("Fixed words per cue (1 = word by word)"),
      outputPath: z.string().optional(),
      apply: z
        .object({
          mode: z.enum(["captions", "markers", "none"]),
          name: z.string().optional(),
          style: captionStyle,
          label: z.number().int().min(0).max(16).optional(),
        })
        .optional()
        .describe("Default none"),
      listCues: z.number().int().min(0).max(500).optional().describe("Cues returned (default 25)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    const wavs: string[] = [];
    try {
      const media = await resolveMedia(args);
      const mode = args.source ?? "auto";
      let cues: Cue[] | undefined;
      let used: Record<string, unknown> = {};
      let srtPath: string | undefined;
      const notes: string[] = [];

      if (mode === "auto" || mode === "sidecar") {
        const sidecars = findSidecars(media.filePath);
        const pick = sidecars.find((f) => args.language && f.toLowerCase().includes(`.${args.language.toLowerCase()}.`)) ?? sidecars[0];
        if (pick) {
          cues = parseSubtitles(fs.readFileSync(pick, "utf8"));
          used = { source: "sidecar", file: pick, others: sidecars.length > 1 ? sidecars.filter((f) => f !== pick) : undefined };
          if (pick.toLowerCase().endsWith(".srt")) srtPath = pick;
        } else if (mode === "sidecar") {
          throw new MediaError("No .srt or .vtt next to the file.");
        }
      }

      let probed: Awaited<ReturnType<typeof probe>> | undefined;
      if (!cues && (mode === "auto" || mode === "embedded")) {
        probed = await probe(media.filePath);
        const text = probed.subtitles.filter((s) => s.isText);
        const pick =
          (args.stream !== undefined ? probed.subtitles.find((s) => s.index === args.stream) : undefined) ??
          text.find((s) => args.language && s.language?.toLowerCase().startsWith(args.language.toLowerCase())) ??
          text.find((s) => s.default) ??
          text[0];
        if (pick && !pick.isText) throw new MediaError(`Stream ${pick.index} is image-based (${pick.codec}); use source:"transcribe".`);
        if (pick) {
          srtPath = args.outputPath ? resolveUserPath(args.outputPath) : subtitleOutPath(media.filePath, probed.subtitles.length > 1 ? `.stream${pick.index}` : "");
          cues = await extractSubtitleStream(media.filePath, pick.index, srtPath);
          used = { source: "embedded", stream: pick.index, language: pick.language, streams: probed.subtitles.length > 1 ? probed.subtitles : undefined };
        } else if (mode === "embedded") {
          throw new MediaError(probed.subtitles.length ? "Only image-based subtitle tracks; use source:\"transcribe\"." : "No subtitle tracks in the file.");
        } else if (probed.subtitles.length) {
          notes.push("Embedded subtitles are image-based; transcribed instead.");
        }
      }

      if (!cues) {
        if (probed && !probed.hasAudio) throw new MediaError("The file has no audio to transcribe.");
        const wav = tempWav();
        wavs.push(wav);
        const start = args.start ?? 0;
        await extractAudio(media.filePath, wav, 16000, start || undefined, args.end ? args.end - start : undefined);
        const result = await runHelper<{ language: string; languageProbability: number; duration: number; device: string; model: string; gpuError?: string; segments: Segment[] }>(
          "transcribe",
          { input: wav, language: args.language, task: args.translate ? "translate" : "transcribe", model: args.model, prompt: args.prompt },
          helperProgress(extra as ToolExtra, "transcribing"),
        );
        const segments = result.segments.map((s) => ({
          ...s,
          start: s.start + start,
          end: s.end + start,
          words: s.words.map(([a, b, w, p]) => [a + start, b + start, w, p] as Word),
        }));
        cues = buildCues(segments, { maxCharsPerLine: args.maxCharsPerLine, maxLines: args.maxLines, wordsPerCue: args.wordsPerCue });
        used = { source: "transcribed", language: result.language, languageProbability: result.languageProbability, model: result.model, device: result.device, gpuError: result.gpuError };
        srtPath = args.outputPath ? resolveUserPath(args.outputPath) : subtitleOutPath(media.filePath, ".transcript");
      } else if (args.wordsPerCue || args.maxCharsPerLine || args.maxLines) {
        notes.push("Line options only apply to transcriptions.");
      }

      if (!srtPath || args.outputPath) {
        srtPath = args.outputPath ? resolveUserPath(args.outputPath) : subtitleOutPath(media.filePath, "");
      }
      if (used.source !== "sidecar" || srtPath !== used.file) {
        fs.mkdirSync(path.dirname(srtPath), { recursive: true });
        fs.writeFileSync(srtPath, formatSrt(cues));
      }

      let applied: unknown;
      const applyMode = args.apply?.mode ?? "none";
      if (applyMode !== "none" && cues.length) {
        const where = placement(args, media);
        const res =
          applyMode === "captions"
            ? await sendCommand("addCaptions", { ...where, cues, style: args.apply?.style, name: args.apply?.name }, { timeoutMs: 180_000 })
            : await sendCommand(
                "addTimedMarkers",
                { ...where, on: media.layer ? "layer" : "comp", label: args.apply?.label, markers: cues.map((c) => ({ time: c.start, duration: c.end - c.start, comment: c.text.replace(/\n/g, " ") })) },
                { timeoutMs: 180_000 },
              );
        if (res.isError) return textResult({ status: "error", srtPath, cueCount: cues.length, applyError: res.data }, true);
        applied = res.data;
      }

      const list = args.listCues ?? 25;
      return textResult({
        status: "success",
        ...used,
        srtPath,
        cueCount: cues.length,
        cues: cues.slice(0, list).map((c) => [c.start, c.end, c.text]),
        more: cues.length > list ? cues.length - list : undefined,
        applied,
        notes: notes.length ? notes : undefined,
      });
    } catch (error) {
      return errorResult(error);
    } finally {
      for (const f of wavs) fs.rm(f, { force: true }, () => {});
    }
  },
);

server.registerTool(
  "detect-beats",
  {
    description:
      "Music analysis of an audio/video file or layer (librosa): tempo, beats, downbeats, onsets with strength, loudness per second. " +
      "apply adds markers for beats/downbeats/onsets at the right comp times (re-running replaces them).",
    inputSchema: {
      ...mediaSource,
      start: z.number().min(0).optional().describe("Source seconds"),
      end: z.number().positive().optional(),
      bpmHint: z.number().min(30).max(300).optional(),
      beatsPerBar: z.number().int().min(2).max(12).optional(),
      tightness: z.number().min(1).max(1000).optional().describe("How strictly beats follow the tempo (100)"),
      apply: z
        .object({
          mode: z.enum(["markers", "none"]),
          which: z.enum(["beats", "downbeats", "onsets"]).optional().describe("Default beats"),
          on: z.enum(["layer", "comp"]).optional(),
          minStrength: z.number().min(0).max(1).optional().describe("onsets: only stronger than this"),
          everyN: z.number().int().min(1).optional(),
          label: z.number().int().min(0).max(16).optional(),
        })
        .optional(),
      list: z.number().int().min(0).max(2000).optional().describe("Times returned per list (default 32)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    const wav = tempWav();
    try {
      const media = await resolveMedia(args);
      const start = args.start ?? 0;
      await extractAudio(media.filePath, wav, 22050, start || undefined, args.end ? args.end - start : undefined);
      const r = await runHelper<{ tempo: number; duration: number; beats: number[]; beatStrength: number[]; downbeats: number[]; onsets: Array<[number, number]>; loudnessPerSecond: number[] }>(
        "beats",
        { input: wav, offset: start, bpmHint: args.bpmHint, beatsPerBar: args.beatsPerBar, tightness: args.tightness },
        helperProgress(extra as ToolExtra, "analysing"),
      );

      let applied: unknown;
      if (args.apply && args.apply.mode === "markers") {
        const which = args.apply.which ?? "beats";
        let times = which === "onsets" ? r.onsets.filter(([, s]) => s >= (args.apply?.minStrength ?? 0.3)).map(([t]) => t) : which === "downbeats" ? r.downbeats : r.beats;
        if (args.apply.everyN) times = times.filter((_, i) => i % args.apply!.everyN! === 0);
        const on = args.apply.on ?? (media.layer ? "layer" : "comp");
        const res = await sendCommand(
          "addTimedMarkers",
          { ...placement(args, media), on, label: args.apply.label, replaceTag: which, markers: times.map((time) => ({ time })) },
          { timeoutMs: 180_000 },
        );
        if (res.isError) return textResult({ status: "error", tempo: r.tempo, applyError: res.data }, true);
        applied = res.data;
      }

      const n = args.list ?? 32;
      const strong = [...r.onsets].sort((a, b) => b[1] - a[1]).slice(0, n).sort((a, b) => a[0] - b[0]);
      return textResult({
        status: "success",
        file: media.filePath,
        tempo: r.tempo,
        duration: r.duration,
        beatCount: r.beats.length,
        beats: r.beats.slice(0, n),
        downbeats: r.downbeats.slice(0, n),
        strongestOnsets: strong,
        loudnessPerSecond: r.loudnessPerSecond.slice(0, 600),
        timesAre: media.layer ? "source seconds (markers are placed at comp time)" : "file seconds",
        applied,
      });
    } catch (error) {
      return errorResult(error);
    } finally {
      fs.rm(wav, { force: true }, () => {});
    }
  },
);

// ---------------------------------------------------------------------------
// Inspiration: analyse a reference edit and the user's clips, then build an edit in one call
// ---------------------------------------------------------------------------

const ANALYSIS_VERSION = 3;
const analysisMemory = new Map<string, unknown>();

/** Cached per file (path, size, modified time) and options, in memory and in the bridge folder. */
async function cached<T>(kind: string, file: string, opts: unknown, make: () => Promise<T>): Promise<T> {
  const stat = fs.statSync(file);
  const key = JSON.stringify([ANALYSIS_VERSION, kind, path.resolve(file), stat.size, stat.mtimeMs, opts]);
  if (analysisMemory.has(key)) return analysisMemory.get(key) as T;
  const dir = path.join(BRIDGE_DIR, "analysis");
  const diskFile = path.join(dir, `${createHash("sha1").update(key).digest("hex")}.json`);
  try {
    const value = JSON.parse(fs.readFileSync(diskFile, "utf8")) as T;
    analysisMemory.set(key, value);
    return value;
  } catch {
    /* not cached yet */
  }
  const value = await make();
  analysisMemory.set(key, value);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(diskFile, JSON.stringify(value));
  } catch {
    /* cache is optional */
  }
  return value;
}

/** Evenly spread positions inside a span, kept away from the cut at each end. */
function spread(count: number): number[] {
  if (count === 1) return [0.5];
  return Array.from({ length: count }, (_, k) => 0.1 + (0.8 * k) / (count - 1));
}

function jpegContent(data: Buffer): ImageContent {
  return { type: "image", data: data.toString("base64"), mimeType: "image/jpeg" };
}

const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "mkv", "avi", "webm", "mxf", "mts", "m2ts", "wmv", "mpg", "mpeg", "3gp", "gif"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "tif", "tiff", "bmp", "webp", "heic", "psd", "exr", "tga"]);
const AUDIO_EXT = new Set(["wav", "mp3", "aac", "m4a", "flac", "ogg", "aif", "aiff", "opus"]);

function listMedia(folder: string, recursive: boolean): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) walk(full);
      } else {
        const ext = path.extname(entry.name).slice(1).toLowerCase();
        if (VIDEO_EXT.has(ext) || IMAGE_EXT.has(ext) || AUDIO_EXT.has(ext)) out.push(full);
      }
    }
  };
  walk(folder);
  return out.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function kindOf(file: string): "video" | "image" | "audio" {
  const ext = path.extname(file).slice(1).toLowerCase();
  return IMAGE_EXT.has(ext) ? "image" : AUDIO_EXT.has(ext) ? "audio" : "video";
}

async function beatsFor(file: string, start: number | undefined, duration: number | undefined, extra?: ToolExtra): Promise<BeatInfo> {
  return cached("beats", file, { start, duration }, async () => {
    const wav = tempWav();
    try {
      await extractAudio(file, wav, 22050, start || undefined, duration);
      return await runHelper<BeatInfo & Record<string, unknown>>("beats", { input: wav, offset: start ?? 0 }, helperProgress(extra, "beats"));
    } finally {
      fs.rm(wav, { force: true }, () => {});
    }
  });
}

server.registerTool(
  "analyze-video",
  {
    description:
      "Study a reference/inspiration edit cheaply: cuts, transitions, shot lengths, pacing, camera motion and its easing per shot, look/colour, " +
      "music tempo and how cuts sit on the beat. Returns numbers plus one contact sheet with several frames per shot (pages for long videos; cached, so more pages are cheap).",
    inputSchema: {
      ...mediaSource,
      start: z.number().min(0).optional(),
      end: z.number().positive().optional(),
      sensitivity: z.number().min(0).max(1).optional().describe("Cut detection (0.5); higher finds more"),
      framesPerShot: z.number().int().min(1).max(6).optional().describe("Default 3 (start, middle, end)"),
      page: z.number().int().min(1).optional().describe("Contact sheet page (default 1)"),
      shotsPerPage: z.number().int().min(2).max(40).optional().describe("Default 12"),
      thumbWidth: z.number().int().min(96).max(400).optional().describe("Default 176"),
      sheet: z.boolean().optional().describe("Default true"),
      beats: z.boolean().optional().describe("Analyse the music (default true if Python tools are set up)"),
      transcribe: z.boolean().optional().describe("Also transcribe speech (voiceover, on-screen talk)"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const media = await resolveMedia(args);
      const file = media.filePath;
      const duration = args.end ? args.end - (args.start ?? 0) : undefined;
      const aOpts = { start: args.start, duration, sensitivity: args.sensitivity };
      const progress = progressReporter("analysing", extra as ToolExtra);
      const analysis = await cached("video", file, aOpts, () =>
        analyseVideo(file, aOpts, (done, total) => void progress?.(done, `frame ${done}/${total}`)?.catch(() => {})),
      );

      const notes: string[] = [];
      let beats: BeatInfo | undefined;
      if (args.beats !== false && analysis.info.hasAudio) {
        if (findPython()) {
          try {
            beats = await beatsFor(file, args.start, duration, extra as ToolExtra);
          } catch (error) {
            notes.push(`Music analysis failed: ${error instanceof Error ? error.message : error}`);
          }
        } else if (args.beats) {
          notes.push(`Music analysis skipped: ${SETUP_HINT}`);
        }
      }
      let transcript: unknown;
      if (args.transcribe && analysis.info.hasAudio) {
        const wav = tempWav();
        try {
          await extractAudio(file, wav, 16000, args.start || undefined, duration);
          const r = await runHelper<{ language: string; segments: Segment[] }>("transcribe", { input: wav }, helperProgress(extra as ToolExtra, "transcribing"));
          const offset = args.start ?? 0;
          transcript = { language: r.language, lines: r.segments.map((s) => [s.start + offset, s.end + offset, s.text]) };
        } finally {
          fs.rm(wav, { force: true }, () => {});
        }
      }

      const overview = summarise(analysis, beats);
      const shots = analysis.shots.filter((s) => !s.black);
      const content: CallToolResult["content"] = [];
      const perPage = args.shotsPerPage ?? 12;
      const pages = Math.max(1, Math.ceil(shots.length / perPage));
      const page = Math.min(args.page ?? 1, pages);
      const pageShots = shots.slice((page - 1) * perPage, page * perPage);
      if (args.sheet !== false && pageShots.length) {
        const f = args.framesPerShot ?? 3;
        const fps = analysis.analysedFps;
        const startIdx = (t: number) => Math.round((t - (args.start ?? 0)) * fps);
        const wanted = pageShots.map((s) => {
          const a = startIdx(s.start);
          const b = Math.max(a + 1, startIdx(s.end));
          return spread(f).map((p) => Math.min(analysis.frames - 1, a + Math.floor(p * (b - a))));
        });
        const grabbed = await grabFrames(file, analysis.info, fps, wanted.flat(), args.thumbWidth ?? 176, args.start);
        const cells: Array<{ image: Rgba; label: string }> = [];
        pageShots.forEach((s, i) => {
          wanted[i].forEach((frame, k) => {
            const image = grabbed.get(frame);
            if (image) cells.push({ image, label: k === 0 ? `#${s.index} ${(frame / fps + (args.start ?? 0)).toFixed(1)}s` : `${(frame / fps + (args.start ?? 0)).toFixed(1)}s` });
          });
        });
        if (cells.length) {
          const perRow = Math.max(1, Math.floor(6 / f)) * f;
          content.push(jpegContent(await sheetJpeg(cells, Math.min(perRow, cells.length))));
        }
      }

      const info = analysis.info;
      const result = {
        status: "success",
        file,
        duration: info.duration,
        size: `${info.width}x${info.height}`,
        fps: info.fps,
        ...overview,
        look: analysis.look,
        shotColumns: ["#", "start", "dur", "in", "camera", "ease", "speed", "activity", "luma", "sat", "colors"],
        shots: shots.map((s) => [s.index, s.start, s.duration, s.transitionIn, s.camera, s.ease, s.motion, s.activity, s.luma, s.saturation, s.palette.slice(0, 2).join(" ")]),
        sheet: content.length ? { page, pages, shots: pageShots.length ? `#${pageShots[0].index}-#${pageShots[pageShots.length - 1].index}` : undefined, rows: "each row: frames from start to end of a shot" } : undefined,
        beats: beats ? { first: beats.beats.slice(0, 16), count: beats.beats.length } : undefined,
        transcript,
        notes: notes.length ? notes : undefined,
      };
      content.push({ type: "text", text: JSON.stringify(compact(result)) });
      return { content };
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  "analyze-clips",
  {
    description:
      "Survey a folder of the user's media for an edit: per clip length, size, audio, shots inside, camera motion, look and colours; images and music listed. " +
      "One contact sheet with a few frames per clip (labels c<n> <time>). Paged with offset/limit; results are cached.",
    inputSchema: {
      folderPath: z.string(),
      recursive: z.boolean().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(40).optional().describe("Clips per call (default 12)"),
      framesPerClip: z.number().int().min(1).max(8).optional().describe("Default 4"),
      thumbWidth: z.number().int().min(80).max(320).optional().describe("Default 160"),
      sheet: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const folder = resolveUserPath(args.folderPath);
      if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new MediaError(`Folder not found: ${folder}`);
      const files = listMedia(folder, !!args.recursive);
      const visual = files.filter((f) => kindOf(f) !== "audio");
      const audio = files.filter((f) => kindOf(f) === "audio");
      const offset = args.offset ?? 0;
      const limit = args.limit ?? 12;
      const pageFiles = visual.slice(offset, offset + limit);
      const perClip = args.framesPerClip ?? 4;
      const width = args.thumbWidth ?? 160;
      const progress = progressReporter("clips", extra as ToolExtra);
      const clips: unknown[] = [];
      const rows: Array<Array<{ image: Rgba; label: string }>> = [];
      let n = offset;
      for (const file of pageFiles) {
        n++;
        const name = path.relative(folder, file);
        await progress?.(n - offset, name).catch(() => {});
        try {
          if (kindOf(file) === "image") {
            const info = await videoInfo(file);
            clips.push({ n, file: name, type: "image", size: `${info.width}x${info.height}` });
            if (args.sheet !== false) {
              const img = await grabFrames(file, info, 0, [0], width);
              const first = img.get(0);
              if (first) rows.push([{ image: first, label: `c${n}` }]);
            }
            continue;
          }
          const a = await cached("clip", file, { fps: 10 }, () => analyseVideo(file, { fps: 10 }));
          clips.push({
            n,
            file: name,
            type: "video",
            dur: a.info.duration,
            size: `${a.info.width}x${a.info.height}`,
            fps: a.info.fps,
            audio: a.info.hasAudio || undefined,
            look: { luma: a.look.luma, sat: a.look.saturation, warmth: a.look.warmth, colors: a.look.palette.slice(0, 3).join(" ") },
            shots: a.shots.filter((s) => !s.black).slice(0, 8).map((s) => [s.start, s.duration, s.camera, s.ease, s.activity]),
          });
          if (args.sheet !== false) {
            const frames = spread(perClip).map((p) => Math.min(a.frames - 1, Math.floor(p * a.frames)));
            const grabbed = await grabFrames(file, a.info, a.analysedFps, frames, width);
            rows.push(frames.filter((f) => grabbed.has(f)).map((f, k) => ({ image: grabbed.get(f)!, label: k === 0 ? `c${n} ${(f / a.analysedFps).toFixed(1)}s` : `${(f / a.analysedFps).toFixed(1)}s` })));
          }
        } catch (error) {
          clips.push({ n, file: name, error: error instanceof Error ? error.message : String(error) });
        }
      }

      const content: CallToolResult["content"] = [];
      if (rows.length) {
        // One row per clip; cells share the first frame's height so the grid lines up.
        const cellH = Math.max(...rows.flat().map((c) => c.image.height));
        const columns = Math.max(...rows.map((r) => r.length));
        const blank: Rgba = { width, height: cellH, data: new Uint8Array(width * cellH * 4) };
        const cells: Array<{ image: Rgba; label: string }> = [];
        for (const row of rows) {
          for (let k = 0; k < columns; k++) cells.push(row[k] ?? { image: blank, label: "" });
        }
        content.push(jpegContent(await sheetJpeg(cells.map((c) => ({ image: c.image.height === cellH ? c.image : padTo(c.image, width, cellH), label: c.label })), columns)));
      }
      const audioInfo = [];
      for (const f of audio.slice(0, 20)) {
        try {
          audioInfo.push({ file: path.relative(folder, f), dur: (await videoInfo(f)).duration });
        } catch {
          audioInfo.push({ file: path.relative(folder, f) });
        }
      }
      content.push({
        type: "text",
        text: JSON.stringify(
          compact({
            status: "success",
            folder,
            total: visual.length,
            showing: `${offset + 1}-${offset + pageFiles.length}`,
            nextOffset: offset + limit < visual.length ? offset + limit : undefined,
            shotColumns: ["start", "dur", "camera", "ease", "activity"],
            clips,
            audio: audioInfo,
          }),
        ),
      });
      return { content };
    } catch (error) {
      return errorResult(error);
    }
  },
);

/** Fits an image into a width x height cell (top-left, black around it). */
function padTo(image: Rgba, width: number, height: number): Rgba {
  const scaled = image.width > width ? resizeToWidth(image, width) : image;
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  for (let y = 0; y < Math.min(height, scaled.height); y++) {
    for (let x = 0; x < Math.min(width, scaled.width); x++) {
      const s = (y * scaled.width + x) * 4;
      const d = (y * width + x) * 4;
      data[d] = scaled.data[s];
      data[d + 1] = scaled.data[s + 1];
      data[d + 2] = scaled.data[s + 2];
    }
  }
  return { width, height, data };
}

const editClip = z.object({
  file: z.string().optional(),
  itemId: z.number().int().optional(),
  in: z.number().min(0).optional().describe("Source seconds"),
  out: z.number().optional(),
  duration: z.number().positive().optional().describe("Instead of out; stills default 3"),
  at: z.number().optional().describe("Comp time; default right after the previous clip"),
  speed: z.number().positive().optional().describe("1 = normal, 2 = double, 0.5 = slow motion"),
  fit: z.enum(["fill", "fit", "none"]).optional(),
  scale: z.number().optional().describe("% on top of fit"),
  position: z.array(z.number()).optional(),
  zoom: z.object({ from: z.number().optional(), to: z.number().optional(), ease: z.boolean().optional() }).optional().describe("Push-in/pull-out in % (100 -> 110)"),
  transition: z
    .object({ type: z.enum(["cut", "crossfade", "fadeBlack", "fadeWhite", "flash", "punch"]), duration: z.number().positive().optional() })
    .optional()
    .describe("Into this clip"),
  effects: z.array(z.object({ name: z.string().optional(), matchName: z.string().optional(), settings: z.record(z.any()).optional() })).optional(),
  muted: z.boolean().optional(),
  name: z.string().optional(),
});

server.registerTool(
  "build-edit",
  {
    description:
      "Assemble a whole edit in one call and one undo step: new comp, clips with in/out, speed, fill/fit, push-ins, transitions (crossfade, fadeBlack, fadeWhite, flash, punch), " +
      "per-clip effects, music with volume/fades, markers. Files are imported (reused if already in the project). Refine afterwards with the other tools.",
    inputSchema: {
      compName: z.string(),
      width: z.number().int().min(4).max(30000).optional().describe("Default: first clip"),
      height: z.number().int().min(4).max(30000).optional(),
      frameRate: z.number().positive().optional(),
      duration: z.number().positive().optional().describe("Default: end of the last clip"),
      bgColor: rgb01.optional(),
      clips: z.array(editClip).min(1).max(500),
      music: z
        .object({
          file: z.string().optional(),
          itemId: z.number().int().optional(),
          start: z.number().min(0).optional().describe("Start this far into the song"),
          volume: z.number().optional().describe("dB"),
          fadeIn: z.number().min(0).optional(),
          fadeOut: z.number().min(0).optional(),
        })
        .optional()
        .describe("Clip audio is muted when music is given (muted:false keeps it)"),
      markers: z.array(z.object({ time: z.number(), comment: z.string().optional() })).optional(),
      open: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const fix = <T extends { file?: string }>(c: T): T => {
        if (!c.file) return c;
        const file = resolveUserPath(c.file);
        if (!fs.existsSync(file)) throw new MediaError(`File not found: ${file}`);
        return { ...c, file };
      };
      const payload = { ...args, clips: args.clips.map(fix), music: args.music ? fix(args.music) : undefined };
      return await callBridge("buildEdit", payload, extra as ToolExtra, 600_000);
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerPrompt(
  "recreate-style",
  {
    description: "Make a video in the style of a reference edit, using your own clips",
    argsSchema: {
      reference: z.string().describe("Path to the inspiration video"),
      clipsFolder: z.string().describe("Folder with your clips"),
      music: z.string().optional().describe("Music file (optional)"),
    },
  },
  (a) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: [
            `Recreate the style of the reference video ${a.reference} using my clips in ${a.clipsFolder}${a.music ? ` and the music ${a.music}` : ""}.`,
            "1. analyze-video on the reference. Note pacing (shot lengths, by quarter), cuts on the beat, transitions, camera moves and their easing, look. Look at more sheet pages only if needed.",
            "2. If the folder holds a few short clips: analyze-clips (page with offset if there are many). If it is a scenepack or long footage: index-footage once, then for each reference shot search-footage with similarTo {file: reference, time: that shot's middle} plus a query and minDuration, and exclude shots already used.",
            "   Pick shots that match each reference shot's content, framing, camera move, energy and colour.",
            `3. ${a.music ? "detect-beats on the music" : "If there is no music, ask whether to use the reference's audio or a track from the folder; detect-beats on it"}. Put cuts on beats/downbeats the way the reference does.`,
            "4. Write the shot list (reference shot -> my clip, in/out, duration, transition) and build it with one build-edit call.",
            "5. Match the look (colour, contrast, letterbox) with effects or an adjustment layer; add text/animation like the reference with the other tools.",
            "6. preview a range of frames, compare with the reference sheet, and fix what differs.",
          ].join("\n"),
        },
      },
    ],
  }),
);

// ---------------------------------------------------------------------------
// Face tracking
// ---------------------------------------------------------------------------

interface FaceTrack {
  id: number;
  start: number;
  end: number;
  size: number;
  center: [number, number];
  /** t, cx, cy, w, h, score, then 10 landmark coordinates */
  samples: number[][];
}

/** Picks, per sample time, the largest face present, then smooths heavily for a calm reframe. */
function reframeFocus(tracks: FaceTrack[], width: number, height: number, smoothSeconds: number): number[][] {
  const byTime = new Map<number, number[]>();
  for (const tr of tracks) {
    for (const s of tr.samples) {
      const cur = byTime.get(s[0]);
      if (!cur || s[4] > cur[4]) byTime.set(s[0], s);
    }
  }
  const times = [...byTime.keys()].sort((a, b) => a - b);
  if (!times.length) return [];
  const raw = times.map((t) => byTime.get(t)!);
  const out: number[][] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i][0];
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let j = i; j >= 0 && t - raw[j][0] <= smoothSeconds / 2; j--) (sx += raw[j][1]), (sy += raw[j][2]), n++;
    for (let j = i + 1; j < raw.length && raw[j][0] - t <= smoothSeconds / 2; j++) (sx += raw[j][1]), (sy += raw[j][2]), n++;
    out.push([t, sx / n, sy / n]);
  }
  // Fewer keyframes: about 6 per second is plenty for a smoothed move.
  const step = Math.max(1, Math.round(out.length / Math.max(1, (times[times.length - 1] - times[0]) * 6)));
  return out.filter((_, i) => i % step === 0 || i === out.length - 1).map(([t, x, y]) => [t, Math.min(width, Math.max(0, x)), Math.min(height, Math.max(0, y))]);
}

server.registerTool(
  "track-faces",
  {
    description:
      "Find and follow faces automatically (local face model): each person gets an ID with box, eyes, nose, mouth and head tilt per frame. " +
      "apply: null per face (parented to the footage, follows position/tilt, Face Height slider), mask per face, blur/pixelate faces, or reframe (new e.g. 9:16 comp that follows the largest face). Returns a check image.",
    inputSchema: {
      ...mediaSource,
      start: z.number().min(0).optional().describe("Source seconds"),
      end: z.number().positive().optional(),
      stepFrames: z.number().int().min(1).max(10).optional().describe("Detect every n frames (1)"),
      smoothing: z.number().min(0).max(1).optional().describe("0-1 (0.5)"),
      threshold: z.number().min(0.3).max(0.95).optional().describe("Detection confidence (0.6)"),
      faces: z.union([z.literal("all"), z.literal("largest"), z.array(z.number().int())]).optional().describe("Which tracks to apply (all)"),
      apply: z
        .object({
          mode: z.enum(["null", "mask", "blur", "reframe", "none"]),
          name: z.string().optional(),
          padding: z.number().min(0.5).max(4).optional().describe("Mask size vs face box (1.3)"),
          feather: z.number().min(0).optional(),
          style: z.enum(["pixelate", "blur"]).optional(),
          amount: z.number().positive().optional().describe("Mosaic blocks or blur amount"),
          rotation: z.boolean().optional().describe("null: follow head tilt (true)"),
          width: z.number().int().optional().describe("reframe size (1080x1920)"),
          height: z.number().int().optional(),
          zoom: z.number().min(100).max(400).optional().describe("reframe: extra zoom %"),
          smoothSeconds: z.number().min(0).max(5).optional().describe("reframe camera smoothing (1)"),
        })
        .optional()
        .describe("Default none"),
      includeSamples: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const media = await resolveMedia(args);
      const r = await workerCall<{ width: number; height: number; sampled: number; tracks: FaceTrack[] }>(
        "faces",
        { input: media.filePath, start: args.start, end: args.end, step: args.stepFrames, smoothing: args.smoothing, threshold: args.threshold },
        helperProgress(extra as ToolExtra, "faces"),
      );
      let tracks = r.tracks;
      if (args.faces === "largest" && tracks.length) tracks = [tracks.reduce((a, b) => (b.size * (b.end - b.start) > a.size * (a.end - a.start) ? b : a))];
      else if (Array.isArray(args.faces)) tracks = tracks.filter((t) => (args.faces as number[]).includes(t.id));

      let applied: unknown;
      const mode = args.apply?.mode ?? "none";
      if (mode !== "none" && tracks.length) {
        if (!media.layer || !media.comp) throw new MediaError("Applying face tracks needs the footage layer (layerId/layerName), not just a file path.");
        const { mode: _m, smoothSeconds, ...rest } = args.apply!;
        const payload: Record<string, unknown> = { compId: media.comp.id, layerId: media.layer.id, mode, ...rest };
        if (mode === "reframe") payload.focus = reframeFocus(tracks, r.width, r.height, smoothSeconds ?? 1);
        else payload.tracks = tracks.map((t) => ({ id: t.id, samples: t.samples }));
        const res = await sendCommand("applyFaces", payload, { timeoutMs: 300_000 });
        if (res.isError) return textResult({ status: "error", faces: tracks.length, applyError: res.data }, true);
        applied = res.data;
      }

      const content: CallToolResult["content"] = [];
      const from = Math.min(...r.tracks.map((t) => t.start));
      const to = Math.max(...r.tracks.map((t) => t.end));
      const times = r.tracks.length ? [...new Set(spread(3).map((p) => Math.round((from + p * (to - from)) * 10) / 10))] : [];
      if (times.length) {
        const info = await videoInfo(media.filePath);
        const fps = 10;
        const grabbed = await grabFrames(media.filePath, info, fps, times.map((t) => Math.round(t * fps)), 320);
        const cells: Array<{ image: Rgba; label: string }> = [];
        for (const t of times) {
          const image = grabbed.get(Math.round(t * fps));
          if (!image) continue;
          const scale = r.width / image.width;
          for (const tr of r.tracks) {
            const s = tr.samples.reduce((best, x) => (Math.abs(x[0] - t) < Math.abs(best[0] - t) ? x : best), tr.samples[0]);
            if (Math.abs(s[0] - t) > 0.25) continue;
            drawRect(image, s[1] - s[3] / 2, s[2] - s[4] / 2, s[3], s[4], scale, [0, 255, 0], `f${tr.id}`);
          }
          cells.push({ image, label: `${t.toFixed(1)}s` });
        }
        if (cells.length) content.push(jpegContent(await sheetJpeg(cells, Math.min(3, cells.length))));
      }
      const shot = (size: number) => (size >= 0.28 ? "closeup" : size >= 0.1 ? "medium" : "wide");
      content.push({
        type: "text",
        text: JSON.stringify(
          compact({
            status: "success",
            frameSize: `${r.width}x${r.height}`,
            framesChecked: r.sampled,
            faces: r.tracks.map((t) => ({ id: t.id, from: t.start, to: t.end, size: t.size, framing: shot(t.size), center: t.center, samples: args.includeSamples ? t.samples : undefined })),
            applied,
            note: r.tracks.length ? undefined : "No faces found. Try a lower threshold, or check the footage has visible faces.",
          }),
        ),
      });
      return { content };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Scenepacks: index a footage folder once, then search it
// ---------------------------------------------------------------------------

const SEARCH_MODEL = process.env.AE_MCP_SEARCH_MODEL || "siglip-b16";

server.registerTool(
  "index-footage",
  {
    description:
      "Prepare a footage folder (scenepack, movie, episodes) for search-footage: splits every video into shots and stores per shot the look, camera motion, faces, sharpness, " +
      "dialogue (speech-to-text) and image-search vectors. Runs once; later calls only add new or changed files.",
    inputSchema: {
      folderPath: z.string(),
      recursive: z.boolean().optional().describe("Default true"),
      transcribe: z.boolean().optional().describe("Dialogue search (default true)"),
      language: z.string().optional(),
      framesPerShot: z.number().int().min(1).max(6).optional().describe("Default 3"),
      reindex: z.boolean().optional().describe("Rebuild everything"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const root = resolveUserPath(args.folderPath);
      if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new MediaError(`Folder not found: ${root}`);
      ensureBridgeDir();
      const dir = indexDir(root, BRIDGE_DIR);
      const index = args.reindex ? { version: INDEX_VERSION, model: SEARCH_MODEL, root, files: {} } : loadIndex(dir, root, SEARCH_MODEL);
      const videos = listMedia(root, args.recursive !== false).filter((f) => kindOf(f) === "video" && !f.includes(".ae-mcp-index"));
      const progress = progressReporter("indexing", extra as ToolExtra);
      const started = Date.now();
      let added = 0;
      const failed: Array<{ file: string; error: string }> = [];
      const seen = new Set<string>();
      for (const [i, file] of videos.entries()) {
        const rel = path.relative(root, file);
        seen.add(rel);
        const stat = fs.statSync(file);
        const known = index.files[rel];
        const wantSpeech = args.transcribe !== false;
        if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs && (known.transcribed || !wantSpeech || !known.hasAudio)) continue;
        await progress?.(i, `${i + 1}/${videos.length} ${rel}`).catch(() => {});
        try {
          const a = await cached("clip", file, { fps: 15 }, () => analyseVideo(file, { fps: 15 }));
          const shots = a.shots.filter((s) => !s.black && s.duration >= 0.2);
          const per = args.framesPerShot ?? 3;
          const times: number[] = [];
          const rows: Array<[number, number]> = [];
          for (const s of shots) {
            const from = times.length;
            for (const p of spread(per)) times.push(Math.round((s.start + p * s.duration) * 1000) / 1000);
            rows.push([from, times.length]);
          }
          const vecPath = vectorFile(dir, rel);
          const emb = await workerCall<{ frames: Array<{ t: number; faces: number; faceSize: number; sharp: number }>; dim: number; count: number }>(
            "embed",
            { input: file, times, output: vecPath, faces: true, model: SEARCH_MODEL },
            helperProgress(extra as ToolExtra, `indexing ${rel}`),
          );
          if (emb.count !== times.length) throw new MediaError(`Read ${emb.count} of ${times.length} frames; the file may be damaged.`);
          let segments: Segment[] = [];
          if (wantSpeech && a.info.hasAudio) {
            const wav = tempWav();
            try {
              await extractAudio(file, wav, 16000);
              segments = (await runHelper<{ segments: Segment[] }>("transcribe", { input: wav, language: args.language }, helperProgress(extra as ToolExtra, `transcribing ${rel}`))).segments;
            } catch (error) {
              failed.push({ file: rel, error: `dialogue: ${error instanceof Error ? error.message : error}` });
            } finally {
              fs.rm(wav, { force: true }, () => {});
            }
          }
          index.files[rel] = {
            file: rel,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            duration: a.info.duration,
            width: a.info.width,
            height: a.info.height,
            fps: a.info.fps,
            hasAudio: a.info.hasAudio,
            transcribed: wantSpeech && a.info.hasAudio && segments.length >= 0,
            dim: emb.dim,
            shots: shots.map((s, k) => {
              const frames = emb.frames.slice(rows[k][0], rows[k][1]);
              // Words, not segments: a segment can run across a cut or a long pause.
              const speech = segments
                .flatMap((g) => (g.words.length ? g.words : [[g.start, g.end, g.text, 1] as Word]))
                .filter(([a, b]) => (a + b) / 2 >= s.start && (a + b) / 2 < s.end)
                .map(([, , w]) => w.trim())
                .join(" ")
                .slice(0, 300);
              return {
                id: `${rel}#${k + 1}`,
                file: rel,
                n: k + 1,
                start: s.start,
                end: s.end,
                camera: s.camera,
                ease: s.ease,
                motion: s.motion,
                activity: s.activity,
                luma: s.luma,
                sat: s.saturation,
                warmth: s.warmth,
                colors: s.palette,
                faces: Math.max(0, ...frames.map((f) => f.faces)),
                faceSize: Math.max(0, ...frames.map((f) => f.faceSize)),
                sharp: frames.reduce((t, f) => t + f.sharp, 0) / Math.max(1, frames.length),
                speech: speech || undefined,
                rows: rows[k],
              };
            }),
          };
          saveIndex(dir, index);
          added++;
        } catch (error) {
          failed.push({ file: rel, error: error instanceof Error ? error.message : String(error) });
        }
      }
      for (const rel of Object.keys(index.files)) if (!seen.has(rel)) delete index.files[rel];
      saveIndex(dir, index);
      const files = Object.values(index.files);
      return textResult({
        status: failed.length && !added ? "error" : "success",
        folder: root,
        index: dir,
        files: files.length,
        newOrUpdated: added,
        shots: files.reduce((t, f) => t + f.shots.length, 0),
        hours: Math.round((files.reduce((t, f) => t + f.duration, 0) / 3600) * 100) / 100,
        withDialogue: files.filter((f) => f.transcribed).length,
        seconds: Math.round((Date.now() - started) / 1000),
        failed: failed.length ? failed : undefined,
      });
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.registerTool(
  "search-footage",
  {
    description:
      "Find shots in an indexed footage folder (index-footage first) without watching it: describe the picture (\"close-up of a woman crying in the rain\"), " +
      "quote dialogue, or give a reference frame to match; filter by length, framing, faces, camera move, brightness, sharpness. " +
      "Returns the best shots with exact file/in/out and one contact sheet (several frames per shot). Use exclude to page past shots already seen or used.",
    inputSchema: {
      folderPath: z.string(),
      query: z.string().optional().describe("What the shot looks like"),
      dialogue: z.string().optional().describe("Words spoken in the shot"),
      similarTo: z.object({ file: z.string(), time: z.number().min(0) }).optional().describe("Match a frame (e.g. from a reference video)"),
      minDuration: z.number().min(0).optional(),
      maxDuration: z.number().positive().optional(),
      shotType: z.enum(["closeup", "medium", "wide"]).optional(),
      minFaces: z.number().int().min(0).optional(),
      maxFaces: z.number().int().min(0).optional(),
      camera: z.string().optional().describe("e.g. static, pan, zoom in, handheld"),
      brightness: z.enum(["dark", "mid", "bright"]).optional(),
      sharpOnly: z.boolean().optional().describe("Skip the blurriest quarter"),
      files: z.array(z.string()).optional().describe("Only files whose path contains one of these"),
      exclude: z.array(z.string()).optional().describe("Shot ids to skip"),
      limit: z.number().int().min(1).max(30).optional().describe("Default 10"),
      framesPerShot: z.number().int().min(1).max(4).optional().describe("Default 3"),
      sheet: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    try {
      const root = resolveUserPath(args.folderPath);
      ensureBridgeDir();
      const dir = indexDir(root, BRIDGE_DIR);
      const index = loadIndex(dir, root, SEARCH_MODEL);
      if (!Object.keys(index.files).length) throw new MediaError(`No index for ${root}. Run index-footage on it first.`);
      if (!args.query && !args.dialogue && !args.similarTo && args.shotType === undefined && args.camera === undefined) {
        throw new MediaError("Give query, dialogue or similarTo (or at least a filter).");
      }
      let query: number[] | undefined;
      if (args.query) {
        query = (await workerCall<{ vectors: number[][] }>("text", { texts: [args.query], model: SEARCH_MODEL }, helperProgress(extra as ToolExtra, "search"))).vectors[0];
      } else if (args.similarTo) {
        const file = resolveUserPath(args.similarTo.file);
        if (!fs.existsSync(file)) throw new MediaError(`File not found: ${file}`);
        query = (await workerCall<{ vector: number[] }>("frame", { input: file, time: args.similarTo.time, model: SEARCH_MODEL })).vector;
      }
      const ranked = rankShots(index, (rel) => loadVectors(vectorFile(dir, rel)), {
        query,
        dialogue: args.dialogue,
        filters: {
          minDuration: args.minDuration,
          maxDuration: args.maxDuration,
          shotType: args.shotType,
          minFaces: args.minFaces,
          maxFaces: args.maxFaces,
          camera: args.camera,
          brightness: args.brightness,
          sharpOnly: args.sharpOnly,
          files: args.files,
          exclude: args.exclude,
        },
      });
      const top = ranked.slice(0, args.limit ?? 10);
      const content: CallToolResult["content"] = [];
      if (args.sheet !== false && top.length) {
        const per = args.framesPerShot ?? 3;
        const fps = 10;
        const cells: Array<{ image: Rgba; label: string }> = [];
        const byFile = new Map<string, number[]>();
        const want = top.map((r) => spread(per).map((p) => Math.round((r.shot.start + p * (r.shot.end - r.shot.start)) * fps)));
        top.forEach((r, i) => byFile.set(r.shot.file, [...(byFile.get(r.shot.file) ?? []), ...want[i]]));
        const grabbed = new Map<string, Map<number, Rgba>>();
        for (const [rel, frames] of byFile) {
          const file = path.join(root, rel);
          const f = index.files[rel];
          grabbed.set(rel, await grabFrames(file, { duration: f.duration, width: f.width, height: f.height, fps: f.fps, hasAudio: f.hasAudio, hasVideo: true, aspect: f.width / f.height }, fps, frames, 176));
        }
        const cellH = Math.max(...[...grabbed.values()].flatMap((m) => [...m.values()].map((im) => im.height)), 1);
        top.forEach((r, i) => {
          want[i].forEach((frame, k) => {
            const image = grabbed.get(r.shot.file)?.get(frame) ?? { width: 176, height: cellH, data: new Uint8Array(176 * cellH * 4) };
            cells.push({ image: image.height === cellH ? image : padTo(image, 176, cellH), label: k === 0 ? `r${i + 1} ${(frame / fps).toFixed(1)}s` : `${(frame / fps).toFixed(1)}s` });
          });
        });
        content.push(jpegContent(await sheetJpeg(cells, Math.max(1, Math.floor(6 / per)) * per)));
      }
      content.push({
        type: "text",
        text: JSON.stringify(
          compact({
            status: "success",
            searched: ranked.length,
            columns: ["r", "id", "file", "in", "out", "dur", "score", "framing", "faces", "camera", "luma", "dialogue"],
            results: top.map((r, i) => [
              i + 1,
              r.shot.id,
              path.join(root, r.shot.file),
              r.shot.start,
              r.shot.end,
              Math.round((r.shot.end - r.shot.start) * 100) / 100,
              Math.round(r.score * 1000) / 1000,
              shotType(r.shot),
              r.shot.faces,
              r.shot.camera,
              r.shot.luma,
              r.shot.speech ? r.shot.speech.slice(0, 90) : undefined,
            ]),
            sheet: content.length ? "rows: r<rank>, frames from start to end of each shot" : undefined,
          }),
        ),
      });
      return { content };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Diagnostics and scripting
// ---------------------------------------------------------------------------


if (RAW_SCRIPTS_ENABLED) {
  bridgeTool("execute-script", {
    description:
      "Run arbitrary ExtendScript (ES3 JavaScript) in After Effects as the body of a function; `return` a JSON-serializable value. " +
      "Runs as one undo step. Use only when no dedicated tool fits. Needs 'Allow raw ExtendScript' ticked in the bridge panel.",
    inputSchema: {
      code: z.string().describe("Function body, e.g. 'return app.project.numItems;'."),
    },
    command: "executeScript",
    destructive: true,
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const subcommand = process.argv[2];
  if (subcommand === "install-bridge") {
    await import(pathToFileURL(path.join(__dirname, "..", "install-bridge.js")).href);
    return;
  }
  if (subcommand === "--version" || subcommand === "-v") {
    console.log(VERSION);
    return;
  }
  if (subcommand === "--help" || subcommand === "-h") {
    console.log("Usage: after-effects-mcp            start the MCP server on stdio");
    console.log("       after-effects-mcp install-bridge   copy the bridge panel into After Effects");
    return;
  }

  ensureBridgeDir();
  console.error(`After Effects MCP server ${VERSION} starting. Bridge folder: ${BRIDGE_DIR}`);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("After Effects MCP server running.");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
