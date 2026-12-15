#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "crypto";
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERSION = "2.0.0";
const RAW_SCRIPTS_ENABLED = /^(1|true|yes)$/i.test(process.env.AE_MCP_ALLOW_RAW_SCRIPTS ?? "");
/** Largest preview image returned inline; bigger frames should be downsampled. */
const MAX_PREVIEW_BYTES = 4_500_000;

const server = new McpServer({ name: "AfterEffectsServer", version: VERSION });

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

type ToolExtra = {
  _meta?: { progressToken?: string | number };
  sendNotification: (notification: any) => Promise<void>;
};

function textResult(value: unknown, isError = false): CallToolResult {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return isError ? { content: [{ type: "text", text }], isError: true } : { content: [{ type: "text", text }] };
}

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof BridgeError || error instanceof WavError ? error.message : String(error);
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
  title: string;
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
      title: spec.title,
      description: spec.description,
      inputSchema: spec.inputSchema,
      annotations: {
        title: spec.title,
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

const COMP_NOTE = "Target the composition with compId, compName or compIndex; with none, the active composition is used.";

const compTarget = {
  compId: z.number().int().positive().optional().describe("Composition ID (stable; from list-compositions or get-project-info)."),
  compName: z.string().optional().describe("Composition name."),
  compIndex: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("1-based project item index (folders and footage count too). Prefer compId or compName."),
};

const layerTarget = {
  layerId: z.number().int().positive().optional().describe("Layer ID (stable across reordering; from get-layers). After Effects 22+."),
  layerName: z.string().optional().describe("Layer name."),
  layerIndex: z.number().int().positive().optional().describe("1-based layer index in the composition."),
};

const vector = z.array(z.number());
const rgb01 = z.array(z.number().min(0).max(1)).length(3).describe("RGB color with channels from 0 to 1.");

const easeSpec = z.union([
  z.object({
    speed: z.number().optional().describe("Temporal speed."),
    influence: z.number().min(0.1).max(100).optional().describe("Temporal influence (0.1-100)."),
  }),
  z
    .array(
      z.object({
        speed: z.number().optional().describe("Per-dimension speed."),
        influence: z.number().min(0.1).max(100).optional().describe("Per-dimension influence (0.1-100)."),
      }),
    )
    .min(1),
]);

const keyframeOptions = z
  .object({
    easyEase: z.boolean().optional().describe("Apply Easy Ease to the keyframe."),
    easyEaseInfluence: z.number().min(0.1).max(100).optional().describe("Influence used when easyEase is true (default 33.333)."),
    interpolationIn: z.enum(["linear", "bezier", "hold"]).optional().describe("Incoming interpolation type."),
    interpolationOut: z.enum(["linear", "bezier", "hold"]).optional().describe("Outgoing interpolation type."),
    temporalContinuous: z.boolean().optional().describe("Enable or disable temporal continuity."),
    temporalAutoBezier: z.boolean().optional().describe("Enable or disable temporal auto-bezier."),
    roving: z.boolean().optional().describe("Set roving keyframe when the property supports it."),
    easeIn: easeSpec.optional(),
    easeOut: easeSpec.optional(),
    spatialTangentsIn: vector.optional().describe("Incoming spatial tangent, e.g. [x,y] or [x,y,z]."),
    spatialTangentsOut: vector.optional().describe("Outgoing spatial tangent, e.g. [x,y] or [x,y,z]."),
    spatialContinuous: z.boolean().optional().describe("Enable or disable spatial continuity."),
    spatialAutoBezier: z.boolean().optional().describe("Enable or disable spatial auto-bezier."),
  })
  .optional()
  .describe("Graph and easing controls for the keyframe.");

const effectTarget = {
  effectIndex: z.number().int().positive().optional().describe("1-based index of the effect on the layer."),
  effectName: z.string().optional().describe("Display name of the effect on the layer."),
  effectMatchName: z.string().optional().describe("matchName of the effect on the layer."),
};

const effectPropertyTarget = {
  propertyPath: z
    .array(z.union([z.string(), z.number().int().positive()]))
    .optional()
    .describe("Path from the effect to the property, e.g. ['Compositing Options', 'Effect Opacity'] or [3, 1]."),
  propertyName: z.string().optional().describe("Property name or matchName directly under the effect."),
  propertyIndex: z.number().int().positive().optional().describe("Property index directly under the effect."),
  keyframeIndex: z.number().int().positive().optional().describe("Edit this existing keyframe instead of finding one by time."),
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

Commands run in After Effects through the "MCP Bridge Auto" panel (Window > mcp-bridge-auto.jsx).
Keep the panel open with "Auto-run commands" ticked. Every tool waits for its own result; you do not
need get-results unless a tool reports a timeout.

Bridge folder: ${BRIDGE_DIR}

## Addressing
- Compositions: compId (stable), compName, or compIndex (project item index). With none, the active comp is used.
- Layers: layerId (stable, AE 22+), layerName, or layerIndex.
- Use list-compositions and get-layers to find IDs.
- Each change is one undo step in After Effects, named "MCP: <command>".

## Reaching anything on a layer
- get-properties shows a layer's full property tree with paths; set-property, add-property and remove-property work on any path.
- get-keyframes / edit-keyframes read and change keyframes, easing and timing.
- get-selection tells you what the user has selected; run-menu-command runs any menu item.
- batch runs many steps in one call and one undo step.
- describe-comp gives a one-call overview of a composition; start there.
- try-change previews a change (before/after frames) and undoes it unless keep is true; undo steps back.
- copy-animation, save-animation, list-animations and apply-animation reuse motion between layers.
- Expression errors are reported by set-property, setLayerExpression and find-expression-errors.

## Projects and files
- new-project, open-project, close-project and save-project manage projects; they never discard unsaved work unless told to (unsavedChanges).
- import-footage takes files, lists, whole folders or a dialog, from any path (~ and %VARS% work), into project folders.

## Anything else a person can do
- get-attributes / set-attributes read and change any object's settings (layers, comps, footage, project, Render Queue); enums by name.
- call-method runs any method of those objects (replace footage, duplicate comps, export MOGRTs, reduce project, ...).
- add-layer adds nulls, cameras, lights, text, shapes, solids, adjustment layers or footage.
- set-selection + run-menu-command reach menu-only features; list-fonts and get-render-queue help with text and output.

## Seeing your work
- render-frame-preview returns a PNG of a comp frame. Use downsample for large comps.

## Common effect matchNames
- Gaussian Blur: ADBE Gaussian Blur 2 · Directional Blur: ADBE Motion Blur · Radial Blur: ADBE Radial Blur
- Camera Lens Blur: ADBE Camera Lens Blur · Unsharp Mask: ADBE Unsharp Mask2
- Brightness & Contrast: ADBE Brightness & Contrast 2 · Curves: ADBE CurvesCustom · Levels: ADBE Pro Levels2
- Hue/Saturation: ADBE HUE SATURATION · Exposure: ADBE Exposure2 · Vibrance: ADBE Vibrance
- Glow: ADBE Glo2 · Drop Shadow: ADBE Drop Shadow · Fractal Noise: ADBE Fractal Noise · Fill: ADBE Fill
Use list-available-effects to search every effect installed (including third-party plugins).

## Effect templates (apply-effect-template)
${EFFECT_TEMPLATES.join(", ")}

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
    title: "Help",
    description: "How to use this After Effects integration: addressing, effect matchNames, templates, and settings.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => textResult(HELP_TEXT),
);

server.registerTool(
  "get-results",
  {
    title: "Last bridge result",
    description:
      "Return the last result written by After Effects. Only needed when a tool timed out; compare _requestId with the ID in the timeout message.",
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
  title: "Check bridge",
  description: "Check that After Effects and the MCP Bridge Auto panel are responding. Returns the bridge and After Effects versions.",
  inputSchema: {},
  command: "ping",
  readOnly: true,
});

const RUN_SCRIPT_COMMANDS = [
  "getProjectInfo",
  "listCompositions",
  "getLayerInfo",
  "createComposition",
  "createTextLayer",
  "createShapeLayer",
  "createSolidLayer",
  "createAdjustmentLayer",
  "centerLayers",
  "getLayerClipFrames",
  "setLayerProperties",
  "setLayerKeyframe",
  "setLayerExpression",
  "applyEffect",
  "applyEffectTemplate",
  "listLayerEffects",
  "listAvailableEffects",
  "setEffectProperty",
  "setEffectKeyframe",
  "applyLayerPreset",
  "removeLayerEffect",
  "addMarker",
  "setLayerAudioLevels",
  "getLayerAudioInfo",
  "addMarkersFromArray",
  "bridgeTestEffects",
] as const;

server.registerTool(
  "run-script",
  {
    title: "Run bridge command",
    description:
      "Run one of the bridge's predefined commands by name with a parameters object, and wait for the result. " +
      "Prefer the dedicated tools; this exists for compatibility.",
    inputSchema: {
      script: z.enum(RUN_SCRIPT_COMMANDS).describe("Name of the predefined command to run."),
      parameters: z.record(z.any()).optional().describe("Parameters for the command."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ script, parameters }, extra) => callBridge(script, parameters ?? {}, extra as ToolExtra),
);

// ---------------------------------------------------------------------------
// Project and compositions
// ---------------------------------------------------------------------------

bridgeTool("get-project-info", {
  title: "Project info",
  description: "Project name, path, unsaved state, item counts, project items (with index and ID), and the active composition.",
  inputSchema: {
    maxItems: z.number().int().positive().max(5000).optional().describe("Maximum project items to list (default 200)."),
  },
  command: "getProjectInfo",
  readOnly: true,
});

bridgeTool("list-compositions", {
  title: "List compositions",
  description: "List all compositions with ID, project item index, size, duration, frame rate and layer count.",
  inputSchema: {},
  command: "listCompositions",
  readOnly: true,
});

bridgeTool("get-layers", {
  title: "List layers",
  description: `List the layers of a composition with index, ID, name, type, timing, parent, switches and effect count. ${COMP_NOTE}`,
  inputSchema: { ...compTarget },
  command: "getLayerInfo",
  readOnly: true,
});

bridgeTool("create-composition", {
  title: "Create composition",
  description: "Create a new composition.",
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
    title: "Import footage",
    description:
      "Import files from anywhere on this computer or the network: one file, a list, a whole folder (optionally recursive, filtered by extension), " +
      "or files the user picks in a dialog. Handles video, audio, images, image sequences, and Photoshop/Illustrator files as layered compositions " +
      "(importAs). Can place items in a project folder (created if missing), skip files already in the project, and add them to a composition " +
      `one after another. Paths may use ~ or %USERPROFILE%. ${COMP_NOTE}`,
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
    title: "Save project",
    description:
      "Save the project in place, to a path you choose (Save As: missing folders are created and .aep is added), or to a location the user picks " +
      "in a dialog. Refuses to replace an existing file unless overwrite is true. Paths may use ~ or %USERPROFILE%.",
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
    title: "New project",
    description:
      "Start a new, empty After Effects project, optionally saving it straight away to savePath. If the open project has unsaved changes, " +
      "pass unsavedChanges: 'save' or 'discard'; otherwise the tool refuses so no work is lost.",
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
    title: "Open project",
    description:
      "Open an .aep project from a path or a dialog. If the open project has unsaved changes, pass unsavedChanges: 'save' or 'discard'.",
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
  title: "Close project",
  description: "Close the open project, leaving an empty untitled one. Pass unsavedChanges: 'save' or 'discard' if it has unsaved changes.",
  inputSchema: { unsavedChanges },
  command: "closeProject",
  destructive: true,
});



bridgeTool("add-to-render-queue", {
  title: "Add to Render Queue",
  description:
    `Add a composition to the Render Queue, optionally apply render/output templates and an output path, and optionally render. ` +
    `The result lists available template names. Rendering blocks After Effects until it finishes. ${COMP_NOTE}`,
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

bridgeTool("create-text-layer", {
  title: "Create text layer",
  description: `Create a text layer. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    text: z.string().describe("Text content."),
    position: vector.optional().describe("Position [x, y] (default comp center at 1920x1080: [960, 540])."),
    fontSize: z.number().positive().optional().describe("Font size (default 72)."),
    color: rgb01.optional(),
    fontFamily: z.string().optional().describe("PostScript font name (default Arial)."),
    alignment: z.enum(["left", "center", "right"]).optional().describe("Paragraph alignment (default center)."),
    startTime: z.number().optional().describe("Start time in seconds."),
    duration: z.number().positive().optional().describe("Duration in seconds (default 5)."),
  },
  command: "createTextLayer",
});

bridgeTool("create-shape-layer", {
  title: "Create shape layer",
  description: `Create a shape layer with a rectangle, ellipse, polygon or star. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    shapeType: z.enum(["rectangle", "ellipse", "polygon", "star"]).optional().describe("Shape (default rectangle)."),
    name: z.string().optional().describe("Layer name."),
    position: vector.optional().describe("Position [x, y]."),
    size: vector.optional().describe("Size [width, height] (default [200, 200])."),
    points: z.number().int().min(3).optional().describe("Number of points for polygon or star (default 5)."),
    fillColor: rgb01.optional(),
    strokeColor: rgb01.optional(),
    strokeWidth: z.number().min(0).optional().describe("Stroke width; 0 for no stroke (default 0)."),
    startTime: z.number().optional().describe("Start time in seconds."),
    duration: z.number().positive().optional().describe("Duration in seconds (default 5)."),
  },
  command: "createShapeLayer",
});

bridgeTool("create-solid-layer", {
  title: "Create solid layer",
  description: `Create a solid layer. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    name: z.string().optional().describe("Layer name."),
    color: rgb01.optional(),
    position: vector.optional().describe("Position [x, y]."),
    size: vector.optional().describe("Size [width, height] (default comp size)."),
    startTime: z.number().optional().describe("Start time in seconds."),
    duration: z.number().positive().optional().describe("Duration in seconds (default 5)."),
  },
  command: "createSolidLayer",
});

bridgeTool("create-adjustment-layer", {
  title: "Create adjustment layer",
  description: `Create an adjustment layer. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    name: z.string().optional().describe("Layer name (default Adjustment Layer)."),
    position: vector.optional().describe("Position [x, y] or [x, y, z]."),
    size: vector.optional().describe("Size [width, height] (default comp size)."),
    startTime: z.number().optional().describe("Start time in seconds."),
    duration: z.number().positive().optional().describe("Duration in seconds."),
  },
  command: "createAdjustmentLayer",
});

bridgeTool("set-layer-properties", {
  title: "Set layer properties",
  description: `Set transform, timing and (for text layers) text properties of a layer. ${COMP_NOTE}`,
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

bridgeTool("setLayerKeyframe", {
  title: "Set layer keyframe",
  description: `Set a keyframe on a layer property (Transform, Effects or Text group) at a time. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    propertyName: z.string().describe("Property name, e.g. 'Position', 'Scale', 'Rotation', 'Opacity'."),
    timeInSeconds: z.number().describe("Keyframe time in seconds."),
    value: z.any().describe("Keyframe value, e.g. [x,y] for Position, [w,h] for Scale, degrees for Rotation, 0-100 for Opacity."),
  },
  command: "setLayerKeyframe",
  idempotent: true,
});

bridgeTool("setLayerExpression", {
  title: "Set layer expression",
  description: `Set or remove an expression on a layer property. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    propertyName: z.string().describe("Property name, e.g. 'Position', 'Scale', 'Rotation', 'Opacity'."),
    expressionString: z.string().describe('Expression source. Pass "" to remove the expression.'),
  },
  command: "setLayerExpression",
  idempotent: true,
});

bridgeTool("center-layers", {
  title: "Center layers",
  description: `Center one layer, the selected layers, or all layers in a composition. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    selectedOnly: z.boolean().optional().describe("Center only the selected layers."),
    allLayers: z.boolean().optional().describe("Center all layers."),
  },
  command: "centerLayers",
  idempotent: true,
});

bridgeTool("get-layer-clip-frames", {
  title: "Layer clip frames",
  description: `Get a layer's clip start/end frames, source frame range and duration in frames. ${COMP_NOTE}`,
  inputSchema: { ...compTarget, ...layerTarget },
  command: "getLayerClipFrames",
  readOnly: true,
});

bridgeTool("duplicate-layer", {
  title: "Duplicate layer",
  description: `Duplicate a layer. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    newName: z.string().optional().describe("Name for the duplicate."),
  },
  command: "duplicateLayer",
});

bridgeTool("delete-layer", {
  title: "Delete layer",
  description: `Delete a layer from a composition (undoable in After Effects). ${COMP_NOTE}`,
  inputSchema: { ...compTarget, ...layerTarget },
  command: "deleteLayer",
  destructive: true,
});

bridgeTool("move-layer", {
  title: "Reorder layer",
  description: `Move a layer to the top or bottom of the stack, or before/after another layer. ${COMP_NOTE}`,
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
  title: "Set layer parent",
  description: `Parent a layer to another layer, or clear its parent when no parent is given. ${COMP_NOTE}`,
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
  title: "Precompose layers",
  description: `Precompose layers into a new composition. Give the layers by indices, names or IDs. ${COMP_NOTE}`,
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
  title: "Apply effect",
  description:
    `Add any effect to a layer by matchName (most reliable, e.g. 'ADBE Gaussian Blur 2') or display name, ` +
    `optionally setting its properties; or apply an .ffx preset with presetPath. ${COMP_NOTE}`,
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
  title: "Apply effect template",
  description: `Apply a predefined effect combination to a layer. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    templateName: z.enum(EFFECT_TEMPLATES).describe("Template to apply."),
    customSettings: z.record(z.any()).optional().describe("Settings that override the template defaults."),
  },
  command: "applyEffectTemplate",
});

bridgeTool("list-layer-effects", {
  title: "List layer effects",
  description: `List the effects on a layer, optionally with their property trees and values. ${COMP_NOTE}`,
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
  title: "List installed effects",
  description: "List effects installed in this After Effects (including plugins), with name, matchName and category. Filter with query.",
  inputSchema: {
    query: z.string().optional().describe("Text to match in effect name, matchName or category."),
    includeObsolete: z.boolean().optional().describe("Include obsolete effects (default false)."),
    maxResults: z.number().int().positive().max(20000).optional().describe("Maximum results (default 5000)."),
  },
  command: "listAvailableEffects",
  readOnly: true,
});

bridgeTool("set-effect-property", {
  title: "Set effect property",
  description: `Set the value, keyframe, expression or keyframe easing of any property of an effect on a layer. ${COMP_NOTE}`,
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

bridgeTool("set-effect-keyframe", {
  title: "Set effect keyframe",
  description: `Set a keyframe on an effect property, with optional interpolation and easing. ${COMP_NOTE}`,
  inputSchema: {
    ...compTarget,
    ...layerTarget,
    ...effectTarget,
    ...effectPropertyTarget,
    value: z.any().describe("Value at the keyframe."),
    timeInSeconds: z.number().optional().describe("Keyframe time in seconds (or give keyframeIndex)."),
    keyframeOptions,
  },
  command: "setEffectKeyframe",
  idempotent: true,
});

bridgeTool("remove-effect", {
  title: "Remove effect",
  description: `Remove one effect, or all effects, from a layer. ${COMP_NOTE}`,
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
  title: "Apply preset",
  description: `Apply an After Effects .ffx animation preset to a layer. ${COMP_NOTE}`,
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
    title: "List presets",
    description: "List .ffx presets in the usual Adobe preset folders or the folders you give.",
    inputSchema: presetSearchSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (params) => presetSearch(params, 500),
);

server.registerTool(
  "search-presets",
  {
    title: "Search presets",
    description: "Search .ffx presets by text in their file name or path.",
    inputSchema: { query: z.string().describe("Text to find in the preset file name or path."), ...presetSearchSchema },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ query, ...params }) => presetSearch(params, 200, query),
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
  title: "Add marker",
  description: `Add a layer marker or composition marker. ${COMP_NOTE}`,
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
  title: "Add markers",
  description: `Add many layer or composition markers at once, e.g. at the peakTimes from analyze-audio-waveform. ${COMP_NOTE}`,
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
  title: "Set audio levels",
  description: `Set a layer's audio levels in dB, per channel if needed, optionally as a keyframe. ${COMP_NOTE}`,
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
  title: "Layer audio info",
  description: `Audio metadata, source file path, existing markers and audio level keyframes of a layer. ${COMP_NOTE}`,
  inputSchema: { ...compTarget, ...layerTarget },
  command: "getLayerAudioInfo",
  readOnly: true,
});

server.registerTool(
  "analyze-audio-waveform",
  {
    title: "Analyze waveform",
    description:
      "Analyze a WAV file (PCM 8/16/24/32-bit or 32/64-bit float, including WAVE_FORMAT_EXTENSIBLE) and return " +
      "normalized amplitudes over time plus detected peak times. Get the path from get-audio-info's sourceFilePath.",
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

server.registerTool(
  "render-frame-preview",
  {
    title: "Preview frame",
    description:
      `Render one frame of a composition and return it as a PNG image, so you can check your work. ` +
      `Large comps are downsampled automatically; set downsample (1-8) to control it. ${COMP_NOTE}`,
    inputSchema: {
      ...compTarget,
      timeInSeconds: z.number().min(0).optional().describe("Frame time in seconds (default: the comp's current time)."),
      downsample: z.number().int().min(1).max(8).optional().describe("Resolution divisor: 2 = half size. Default fits about 1920 px wide."),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args, extra) => {
    ensureBridgeDir();
    const outputPath = path.join(BRIDGE_DIR, `preview-${randomUUID()}.png`);
    try {
      const result = await sendCommand("renderFramePreview", { ...args, outputPath }, {
        onProgress: progressReporter("renderFramePreview", extra as ToolExtra),
      });
      if (result.isError) {
        return textResult(result.data, true);
      }
      const png = await waitForPng(outputPath, 30_000);
      if (png.length > MAX_PREVIEW_BYTES) {
        return textResult(
          {
            status: "error",
            message: `The preview is ${(png.length / 1e6).toFixed(1)} MB, too large to return. Try a higher downsample value.`,
            ...result.data,
          },
          true,
        );
      }
      return {
        content: [
          { type: "image", data: png.toString("base64"), mimeType: "image/png" },
          { type: "text", text: JSON.stringify(result.data) },
        ],
      };
    } catch (error) {
      return errorResult(error);
    } finally {
      fs.rm(outputPath, { force: true }, () => undefined);
    }
  },
);

// ---------------------------------------------------------------------------
// Generic property access: anything on a layer, by path
// ---------------------------------------------------------------------------

const PATH_NOTE =
  "A path goes from the layer down, as an array of matchNames, display names or 1-based indexes, e.g. " +
  "['ADBE Transform Group','ADBE Position'], ['ADBE Effect Parade', 1, 'Blurriness'] or the string 'Transform/Opacity'. " +
  "get-properties returns the exact path of every property; prefer matchNames, which do not depend on AE's UI language.";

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

const VALUE_NOTE =
  "Values: numbers; arrays for multi-dimensional properties ([x,y] or [x,y,z]); colors as [r,g,b] or [r,g,b,a] from 0 to 1; " +
  "paths (masks, shape paths) as { vertices: [[x,y],...], inTangents?, outTangents?, closed? }; " +
  "Source Text as a string or { text, font (PostScript name), fontSize, fillColor, strokeColor, strokeWidth, tracking, leading, justification: left|center|right|full, ... }; " +
  "markers as { comment, duration, chapter, url, label }.";

bridgeTool("get-properties", {
  title: "Get layer properties",
  description:
    "Read a layer's property tree: every group and property with its name, matchName, path, value, keyframe count, expression and expression error. " +
    "Covers transform, effects, masks, text, shape contents, layer styles, 3D and material options. " +
    `Start without a path (depth 2) and drill in with path. ${COMP_NOTE}`,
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
  title: "Set any property",
  description:
    "Set any property on a layer by path: a value, a keyframe at a time, a list of keyframes with easing, an expression, " +
    "the on/off switch of an effect, mask or shape item, or its name. Reports expression errors as a failure. " +
    `If the property is already animated and no time is given, a keyframe is set at the current time, as in the UI. ${VALUE_NOTE} ${COMP_NOTE}`,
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
  title: "Add property",
  description:
    "Add a property to a group on a layer by matchName, e.g. a mask ('ADBE Mask Atom' under 'ADBE Mask Parade'), " +
    "a shape group ('ADBE Vector Group' under 'ADBE Root Vectors Group', then items such as 'ADBE Vector Shape - Rect', " +
    "'ADBE Vector Shape - Ellipse', 'ADBE Vector Shape - Star', 'ADBE Vector Shape - Group', 'ADBE Vector Graphic - Fill', " +
    "'ADBE Vector Graphic - Stroke', 'ADBE Vector Graphic - G-Fill', 'ADBE Vector Filter - Trim', 'ADBE Vector Filter - Repeater', " +
    "'ADBE Vector Filter - Offset' under its 'ADBE Vectors Group'), an effect (under 'ADBE Effect Parade'), or a text animator " +
    "('ADBE Text Animator' under ['ADBE Text Properties','ADBE Text Animators'], then e.g. 'ADBE Text Opacity' under its " +
    "'ADBE Text Animator Properties' and 'ADBE Text Selector' under 'ADBE Text Selectors'). Returns the new property's path. " +
    COMP_NOTE,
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
  title: "Remove property",
  description: `Delete an effect, mask, shape item, text animator or other removable property by path. ${COMP_NOTE}`,
  inputSchema: { ...compTarget, ...layerTarget, path: propertyPath },
  command: "removeProperty",
  destructive: true,
});

bridgeTool("get-keyframes", {
  title: "Get keyframes",
  description:
    "List a property's keyframes: time, value, interpolation, temporal ease (speed and influence), continuity, spatial tangents, roving and selection. " +
    COMP_NOTE,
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
  title: "Edit keyframes",
  description:
    "Change existing keyframes on a property: delete them, set their value, change interpolation or easing (keyframeOptions), " +
    "or retime them (shiftSeconds moves them; scaleTime stretches them around scaleAnchorTime). " +
    "Choose keyframes with keyIndices, fromTime/toTime, selectedOnly, or all. Returns the property's keyframes afterwards. " +
    COMP_NOTE,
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
  title: "Get selection",
  description:
    "What the user has selected in After Effects: the active composition, playhead time, work area, selected layers, " +
    "selected properties (with paths for set-property) and their selected keyframes, and selected project items. " +
    "Use it when the user says 'this layer' or 'these keyframes'.",
  inputSchema: {},
  command: "getSelection",
  readOnly: true,
});

bridgeTool("run-menu-command", {
  title: "Run menu command",
  description:
    "Run any After Effects menu command by its menu text (or numeric command ID), optionally after opening a composition, " +
    "moving the playhead and selecting layers, as most commands act on the selection. Reaches menu-only features such as " +
    "'Sequence Layers...', 'Convert Expression to Keyframes', 'Convert Audio to Keyframes', 'Create Shapes from Vector Layer', " +
    "'Create Masks from Text', 'Undo' and 'Redo'. Names must match the menu in AE's UI language exactly. " +
    "Commands that open a dialog wait for the user.",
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
  title: "Find expression errors",
  description: `List every expression in a composition (or all with allComps) that After Effects reports as failing, with the error text. ${COMP_NOTE}`,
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
  title: "Run several commands",
  description:
    "Run several bridge commands in order in one round trip, as a single undo step. Each step is { command, args }, where command is " +
    "the bridge name of a tool (set-property → setProperty, add-property → addProperty, create-text-layer → createTextLayer, " +
    "apply-effect → applyEffect, ...) and args are that tool's arguments. Stops at the first failure unless stopOnError is false. " +
    "Use it to build a whole animation or shape at once.",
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
  title: "Describe composition",
  description:
    "One-call overview of a composition: settings, markers, and every layer with type, parent, timing, switches, blending mode, " +
    "track matte, source, text, effects, mask and marker counts, which properties are animated (with paths and key ranges), " +
    `and its expressions with any errors. Use it first to orient yourself. ${COMP_NOTE}`,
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
    title: "Try a change",
    description:
      "Preview a change without keeping it: renders the frames, runs the steps (as in batch), renders the frames again, " +
      "then undoes everything. Returns before and after images. Set keep: true to apply it for real. " +
      "Use it to compare options before committing to one. " + COMP_NOTE,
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
  title: "Undo",
  description:
    "Undo the last steps in After Effects (Edit > Undo). Every MCP change is one undo step named 'MCP: <command>', " +
    "but the user's own actions are on the same undo stack, so check with describe-comp or get-selection if unsure.",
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
  title: "Copy animation",
  description:
    "Copy keyframes (with easing), expressions and effects from one layer to other layers, in the same or another composition. " +
    "The source is chosen with the comp and layer fields. Properties that do not exist on a target are reported as skipped. " +
    COMP_NOTE,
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
    title: "Save animation",
    description:
      "Save a layer's keyframes, easing, expressions and effects to the animation library under a name, to apply later with apply-animation. " +
      `Library folder: ${ANIMATION_DIR}. ${COMP_NOTE}`,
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
    title: "List saved animations",
    description: `List the animations in the library (${ANIMATION_DIR}).`,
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
    title: "Apply saved animation",
    description:
      "Apply an animation from the library (see list-animations) to one or more layers: keyframes with easing, expressions and effects. " +
      `Target layers with targetLayerIds/Names/Indices, a single layer field, or useSelection. ${COMP_NOTE}`,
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

const OBJECT_TARGET_NOTE =
  "target picks the object: project; item (itemId/itemName/itemIndex: any project item, including comps, footage and folders); " +
  "comp; layer; property (layer + path); footageSource (an item's interpretation: alpha, frame rate, fields, loop); " +
  "renderQueue; renderQueueItem (rqIndex); outputModule (rqIndex, omIndex); viewer; app (read only).";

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

const REFERENCE_NOTE =
  "Values and arguments may refer to objects: {\"$item\": id or name}, {\"$comp\": id or name}, {\"$layer\": id, name or {layerIndex}}, " +
  "{\"$property\": path} (on the target layer), {\"$file\": path}, {\"$folder\": path}, {\"$enum\": \"BlendingMode.SCREEN\"}, " +
  "{\"$marker\": {comment, duration}}, {\"$ease\": {speed, influence}}.";

bridgeTool("get-attributes", {
  title: "Get object attributes",
  description:
    "Read every attribute of an After Effects object, and list its methods: e.g. a layer's switches, timing, blending mode, track matte, quality " +
    "and label; a composition's size, frame rate, duration, background color, motion blur and renderer; footage interpretation; Render Queue " +
    `settings; project settings. Enum values are shown as names (BlendingMode.SCREEN). ${OBJECT_TARGET_NOTE}`,
  inputSchema: {
    ...objectTarget,
    names: z.array(z.string()).optional().describe("Only these attributes."),
    includeMethods: z.boolean().optional().describe("Include the list of methods (default true)."),
  },
  command: "getAttributes",
  readOnly: true,
});

bridgeTool("set-attributes", {
  title: "Set object attributes",
  description:
    "Set attributes on any After Effects object, the same settings a person changes in panels and dialogs. Examples: layer " +
    "{ blendingMode: 'SCREEN', shy: true, motionBlur: true, threeDLayer: true, inPoint: 1, outPoint: 4, stretch: 50, label: 9, parent: {\"$layer\": \"Null 1\"} }; " +
    "comp { width: 1080, height: 1920, duration: 15, frameRate: 30, bgColor: [0,0,0], workAreaStart: 0, motionBlur: true }; " +
    "footageSource { conformFrameRate: 24, loop: 3, alphaMode: 'PREMULTIPLIED' }; item { name: 'Logo', label: 3, parentFolder: {\"$item\": \"Assets\"} }. " +
    `Enum attributes take names. Returns before/after for each. ${REFERENCE_NOTE} ${OBJECT_TARGET_NOTE}`,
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
    title: "Call object method",
    description:
      "Call a method of an After Effects object, for actions with no dedicated tool. Examples: item replace({\"$file\": path}) or " +
      "replaceWithSolid(...), comp duplicate(), layer replaceSource({\"$item\": id}, true), layer applyPreset({\"$file\": path}), " +
      "property addToMotionGraphicsTemplate({\"$comp\": id}), comp exportAsMotionGraphicsTemplate(true, path), project reduceProject([{\"$item\": id}]), " +
      "project removeUnusedFootage(), project consolidateFootage(), renderQueueItem duplicate(), outputModule applyTemplate('H.264 - Match Render Settings'), " +
      "renderQueueItem remove(), renderQueue queueInAME(true). get-attributes lists the methods of any object. " +
      `${REFERENCE_NOTE} ${OBJECT_TARGET_NOTE}`,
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
  title: "Add layer",
  description:
    "Add any kind of layer: null, camera, light, text, boxText (paragraph text), shape, solid, adjustment, or a project item (footage or precomp). " +
    "Optionally name it, place it, make it 3D, parent it, set its start time and stack it above or below another layer. " + COMP_NOTE,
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
  title: "Set selection",
  description:
    "Do what a person does before using a menu command: open a composition in the viewer, move the playhead, set the work area, " +
    "select layers, properties and keyframes, or select project items. Pairs with run-menu-command. " + COMP_NOTE,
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
  title: "List fonts",
  description: "List installed fonts with the PostScript names Source Text needs. Filter with search. After Effects 24+.",
  inputSchema: {
    search: z.string().optional().describe("Match family, style or PostScript name, e.g. 'Montserrat Bold'."),
    limit: z.number().int().positive().max(5000).optional().describe("Maximum fonts returned (default 200)."),
  },
  command: "listFonts",
  readOnly: true,
});

bridgeTool("get-render-queue", {
  title: "Get Render Queue",
  description:
    "List Render Queue items with status, time span, output files and available templates. Change them with set-attributes or call-method " +
    "(targets renderQueueItem and outputModule).",
  inputSchema: {},
  command: "getRenderQueue",
  readOnly: true,
});

// ---------------------------------------------------------------------------
// Diagnostics and scripting
// ---------------------------------------------------------------------------

bridgeTool("run-bridge-test", {
  title: "Bridge test",
  description: `End-to-end test: applies a Gaussian Blur and a drop shadow to a layer (layer 1 if none is given). ${COMP_NOTE}`,
  inputSchema: { ...compTarget, ...layerTarget },
  command: "bridgeTestEffects",
  mapArgs: (args) => ({ layerIndex: 1, ...args }),
});

if (RAW_SCRIPTS_ENABLED) {
  bridgeTool("execute-script", {
    title: "Execute ExtendScript",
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
