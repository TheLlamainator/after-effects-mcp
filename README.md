# After Effects MCP Server

[![CI](https://github.com/TheLlamainator/after-effects-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/TheLlamainator/after-effects-mcp/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-18%2B-2ea44f)](https://nodejs.org/)
[![After%20Effects](https://img.shields.io/badge/adobe-after%20effects-7A3FF2)](https://www.adobe.com/products/aftereffects.html)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Control Adobe After Effects from an AI assistant through MCP. A small bridge panel runs inside After Effects and carries out the commands; the assistant can build compositions, animate anything on a layer, apply effects and presets, work with markers and audio, and look at rendered frames to check its own work.

---

## Highlights

- **Do what a person can do.** Read and change the settings of any object (layers, compositions, footage, project, Render Queue), call After Effects' own functions, add any kind of layer, select things and run any menu command.
- **Reach anything on a layer.** Read a layer's full property tree and set any property by path: transform, effects, masks, text, shape contents, layer styles, 3D and material options.
- **Full keyframe control.** Keyframes with easing, interpolation, spatial tangents and roving; edit, delete or retime existing keys.
- **Sees its own work.** Renders the current frame or a contact sheet of many frames, with a labelled coordinate grid and point markers; screenshots the After Effects window; previews a change (before/after) without keeping it.
- **Tracks, rotoscopes and draws.** Tracks points through footage and applies the motion to nulls, layers, masks or a corner pin; animates roto masks; draws shapes, paths and write-on strokes.
- **3D and expressions.** Cameras, camera moves, lights, depth of field and renderers in one call; expression presets (wiggle, loop, follow, look-at, counters, typewriter and more) or your own, with a test run that reports errors.
- **Runs on its own.** The bridge starts with After Effects and runs commands without any clicks.
- **Light on tokens.** Short tool descriptions with shared notes sent once, and compact results.
- **One undo step per change.** Every command appears in Edit > Undo as `MCP: <command>`.
- **Reliable.** Each tool waits for its own result; no polling for results, no mixed-up replies.
- **Reusable motion.** Copy animation between layers or save it to a library and apply it later.
- **Subtitles and beats.** Gets subtitles from sidecar files or embedded tracks, or transcribes speech locally with word timings (faster-whisper, on the GPU if there is one), and adds them as captions or markers. Finds tempo, beats and downbeats in music (librosa) for cutting on the beat.
- **Make it like this.** Studies a reference edit locally (cuts, dissolves, fades, shot lengths, camera moves and their easing, look, cuts on the beat) and surveys your clips folder, sending the assistant numbers and one contact sheet instead of hundreds of frames. Then builds the whole edit in one call.
- **Searches scenepacks.** Indexes hours of footage once (shots, look, faces, dialogue, image-search vectors), then finds shots by description, quoted dialogue or a reference frame in milliseconds, without watching anything.
- **Face tracking.** Finds and follows every face automatically, then adds nulls that follow each face (with head tilt), face masks, face blur, or a vertical reframe that follows the speaker.
- **Audio-aware.** Analyze WAV files and turn peaks into markers.

## Requirements

- Adobe After Effects (tested paths cover 2025 and 2026 on Windows; macOS is supported by the installer)
- Node.js 18 or later
- Optional, for subtitles and beats: ffmpeg on PATH, and Python 3.9 to 3.13 (`npm run setup-media`)

In After Effects, turn on **Edit > Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network** (on macOS: After Effects > Settings), then restart After Effects.

## Quick Start

1. Clone, install and build:

```bash
git clone https://github.com/TheLlamainator/after-effects-mcp.git
cd after-effects-mcp
npm install
```

`npm install` also builds the project. Run `npm run build` again after changing the code.

2. Install the bridge panel into After Effects:

```bash
npm run install-bridge
```

It copies the bridge into your per-user After Effects script folders for every installed version, so no admin rights are needed. A copy goes into `Scripts/Startup` so the bridge starts by itself whenever After Effects launches.

3. Add the server to your MCP client (see below).

4. Restart After Effects. The bridge is running; commands are carried out automatically with nothing to click. **Window > mcp-bridge-auto.jsx** opens an optional dockable panel with a log.

   If the assistant reports that After Effects did not pick up a command and the panel is not open, your After Effects version may ignore the per-user Startup folder. Run `npm run install-bridge -- --system` (asks for admin rights once) to put the startup script in the application's own Startup folder, or keep the panel docked in your workspace.

5. Optional, for speech-to-text and beat detection: `npm run setup-media`. It creates a private Python environment (`.venv-media`) with faster-whisper and librosa, plus CUDA libraries if you have an NVIDIA GPU. It needs Python 3.9 to 3.13 and ffmpeg on PATH. Whisper models download on first use.

6. Ask your assistant to run `check-bridge`. It should report the bridge and After Effects versions.

## Add to your MCP client

The server is started by your MCP client. Use the absolute path to `build/index.js` in your clone.

### Claude Code

```bash
claude mcp add -s user AfterEffectsMCP -- node "/absolute/path/to/after-effects-mcp/build/index.js"
```

Then restart Claude Code or reconnect with `/mcp`.

### Claude Desktop

Edit `claude_desktop_config.json` (Windows: `%APPDATA%\Claude\`, macOS: `~/Library/Application Support/Claude/`):

```json
{
  "mcpServers": {
    "AfterEffectsMCP": {
      "command": "node",
      "args": ["C:\\path\\to\\after-effects-mcp\\build\\index.js"]
    }
  }
}
```

Fully restart Claude Desktop afterwards.

### VS Code and other clients

Any MCP-capable client works with the same settings: command `node`, args `["<absolute path>/build/index.js"]`.

## How it works

```mermaid
flowchart LR
    A[AI client<br/>Claude Code / Claude Desktop / VS Code] -->|MCP over stdio| B[MCP server<br/>build/index.js]
    B -->|ae_command.json| C[Bridge folder<br/>Documents/ae-mcp-bridge]
    C --> D[Bridge panel<br/>mcp-bridge-auto.jsx]
    D --> E[Adobe After Effects]
    D -->|ae_mcp_result.json| C
    C --> B
```

```mermaid
sequenceDiagram
    participant Client as MCP client
    participant Server as MCP server
    participant Bridge as AE bridge panel
    participant AE as After Effects

    Client->>Server: tools/call (e.g. set-property)
    Server->>Server: write command with a request ID
    Bridge->>Bridge: picks up the command (checks every 0.5 s)
    Bridge->>AE: run it as one undo step
    AE-->>Bridge: result or error
    Bridge->>Server: write result with the same request ID
    Server-->>Client: result (isError on failure)
```

- Tools wait for their own result. Calls are handled one at a time, so results never mix.
- If the panel does not pick up a command within 15 seconds, the tool fails with a clear message and the command is withdrawn, so it will not run later by surprise.
- Long operations send progress notifications to clients that support them.

## Addressing compositions and layers

- **Compositions:** `compId` (stable), `compName`, or `compIndex` (project item index). With none, the **active** composition is used.
- **Layers:** `layerId` (stable, After Effects 22+), `layerName`, or `layerIndex`. Layer tools require one of these.
- **Properties:** a path from the layer down, as matchNames, display names or 1-based indexes, for example `["ADBE Transform Group", "ADBE Position"]`, `["ADBE Effect Parade", 1, "Blurriness"]` or `"Transform/Opacity"`. `get-properties` returns the exact path of every property. matchNames work in every UI language.

Start with `describe-comp` to get an overview, or `get-selection` when you mean "this layer".

## Tool catalog

### Overview and inspection

| Tool | What it does |
|---|---|
| `check-bridge` | Check that After Effects and the panel respond |
| `get-help` | Usage notes, addressing, common effect matchNames |
| `get-project-info` | Project path, unsaved state, items with IDs |
| `list-compositions` | All compositions with ID, size, duration, frame rate |
| `describe-comp` | One-call overview: every layer with type, parent, timing, switches, effects, animated properties and expressions |
| `get-selection` | Active comp, playhead, selected layers, properties and keyframes |

### Generic property access

| Tool | What it does |
|---|---|
| `get-properties` | A layer's property tree with paths, values, keyframe counts and expressions |
| `set-property` | Set a value, keyframe(s) with easing, expression, on/off switch or name on any property |
| `add-property` | Add masks, shape groups and shape items, effects, text animators and selectors |
| `remove-property` | Delete effects, masks, shape items, text animators |
| `get-keyframes` | Keyframes with time, value, interpolation, easing and tangents |
| `edit-keyframes` | Delete, re-value, re-ease or retime (shift or scale) keyframes |
| `find-expression-errors` | Every failing expression in a comp or the whole project |
| `run-menu-command` | Run any menu command by name, after selecting layers |
| `batch` | Many commands in one call and one undo step |

### Any object

| Tool | What it does |
|---|---|
| `get-attributes` | Every setting of a project, item, composition, layer, property, footage interpretation, Render Queue item or output module, plus its methods |
| `set-attributes` | Change those settings: layer switches, timing, blending mode, track matte, label, parent; comp size, duration, frame rate; footage frame rate, alpha, loop; and more. Enum values by name |
| `call-method` | Call any method of those objects: replace footage, duplicate comps, export Motion Graphics Templates, reduce or consolidate the project, apply output templates, send to Media Encoder |
| `add-layer` | Nulls, cameras, lights, point or paragraph text, shapes, solids, adjustment layers, footage or precomps |
| `set-selection` | Open a comp in the viewer, move the playhead, set the work area, select layers, properties, keyframes or project items |
| `list-fonts` | Installed fonts with PostScript names for Source Text (AE 24+) |
| `get-render-queue` | Render Queue items, status, outputs and templates |

Arguments can refer to After Effects objects: `{"$item": id or name}`, `{"$comp": ...}`, `{"$layer": ...}`, `{"$property": path}`, `{"$file": path}`, `{"$enum": "BlendingMode.SCREEN"}`, `{"$marker": {...}}`, `{"$ease": {...}}`.

### Seeing

| Tool | What it does |
|---|---|
| `preview` | Render the current frame, chosen times or a range. Several frames come back as one labelled contact sheet. Options: coordinate `grid`, `markers` at comp points, `isolateLayers`, `maxWidth` |
| `screenshot` | Screenshot of the After Effects window (or the whole screen), for panels, dialogs and the timeline |

### 3D, expressions, tracking and drawing

| Tool | What it does |
|---|---|
| `set-comp-settings` | Size (anchored to the centre or a corner), pixel aspect, frame rate, duration, start time, background, renderer, motion blur, shutter, frame blending, resolution and more |
| `setup-3d` | Make layers 3D, pick a renderer, add a camera (focal length, depth of field, focus on a layer), a camera move (orbit, dolly, push in, truck, pedestal) and lights with shadows |
| `expression` | Write an expression from a preset or your own source. `test: true` evaluates it at chosen times and reports values or errors without keeping it |
| `track` | Track up to 8 points through a time range (forwards or backwards) and apply the motion to nulls, a layer property, a mask, two-point transform or a four-point corner pin. Returns confidence per point and a check image |
| `roto-mask` | Create or animate a mask from point lists per time: rotoscoping, with feather, expansion and mode |
| `draw` | Shape layers from rectangles, ellipses, stars, polygons, open or closed paths (straight or smoothed through the points), with fill, stroke, line caps and joins, and an animated write-on |

### Undo

| Tool | What it does |
|---|---|
| `try-change` | Run steps, return before/after frames, then undo (or `keep: true`) |
| `undo` | Step back through After Effects' undo history |

### Project and layers

| Tool | What it does |
|---|---|
| `new-project`, `open-project`, `close-project` | Start, open or close projects; unsaved work is only saved or discarded when you say so |
| `save-project` | Save in place, to any path (folders created, `.aep` added, no silent overwrite), or via a Save dialog |
| `create-composition` | New composition |
| `import-footage` | Import files, lists, whole folders or dialog picks from any path, as footage, sequences or layered comps, into project folders and compositions |
| `add-to-render-queue` | Queue a composition with templates and output path; optionally render |
| `set-layer-properties` | Common layer settings in one call |
| `duplicate-layer`, `delete-layer`, `move-layer`, `set-layer-parent`, `precompose-layers`, `center-layers` | Layer operations |

### Effects and presets

| Tool | What it does |
|---|---|
| `apply-effect` | Add an effect by name or matchName, with optional settings |
| `apply-effect-template` | Ready-made looks (blur, glow, color balance, drop shadow, and more) |
| `list-layer-effects`, `list-available-effects` | Effects on a layer, or every effect installed |
| `set-effect-property`, `remove-effect` | Edit or remove effects |
| `apply-preset`, `list-presets` | Animation presets (`.ffx`); `list-presets` takes an optional search `query` |

### Animation library

| Tool | What it does |
|---|---|
| `copy-animation` | Copy keyframes, easing, expressions and effects from one layer to others |
| `save-animation`, `list-animations`, `apply-animation` | Keep named animations as JSON files and reuse them |

### Subtitles and beats

| Tool | What it does |
|---|---|
| `get-subtitles` | Subtitles for a file or footage layer: a sidecar `.srt`/`.vtt`, else an embedded text track, else local speech-to-text (any language, optional translation to English, word-by-word cues possible). Writes an `.srt` next to the media and can add a styled caption layer or markers at the right comp times |
| `detect-beats` | Tempo, beats, downbeats, onsets with strength and loudness per second; can add beat, downbeat or onset markers to the layer or comp |

### Inspiration: recreate an edit with your clips

| Tool | What it does |
|---|---|
| `analyze-video` | Studies a reference video on your machine: every cut, dissolve, fade through black and flash; shot lengths and pacing over time; camera move per shot (static, pan, tilt, zoom, handheld) with its easing and speed per third; brightness, saturation, warmth, palette, shadows/midtones/highlights, letterbox; music tempo and how many cuts land on the beat. Returns a few hundred tokens of numbers plus one JPEG contact sheet with several frames per shot (start, middle, end), in pages for long videos. Cached |
| `analyze-clips` | Surveys a folder of your media: per clip length, size, audio, shots inside, camera motion and look; stills and music listed. One contact sheet with a few frames per clip. Paged and cached |
| `build-edit` | Builds the edit in one call and one undo step: new comp, clips with in/out, speed, fill/fit, push-ins, transitions (crossfade, fade through black or white, flash, punch-in), per-clip effects, music with volume and fades, markers |

The `recreate-style` prompt runs the whole workflow: analyse the reference, survey your clips, match shots, cut on the beat, `build-edit`, then compare with `preview`.

Why this is cheap: frames are analysed locally by ffmpeg and the server, not by the model. A 3-minute reference costs roughly one image (about 1,000 tokens) plus a short table, instead of thousands of frames.

### Scenepacks and faces

| Tool | What it does |
|---|---|
| `index-footage` | Prepares a folder of footage (scenepack, movie, episodes) for search, once: splits every video into shots and stores per shot the look, camera move, faces and framing, sharpness, dialogue (speech-to-text) and image-search vectors (SigLIP). Later runs only add new or changed files |
| `search-footage` | Finds shots in an indexed folder by description ("close-up of a woman crying in the rain"), quoted dialogue, or similarity to a frame (for example a shot of the reference you are recreating). Filters: length, close-up/medium/wide, faces, camera move, brightness, sharpness, files, exclude. Returns exact file/in/out plus one contact sheet with several frames per result |
| `track-faces` | Finds and follows faces (OpenCV YuNet): a stable ID per person, box, eyes, nose, mouth and head tilt per frame. Applies as a null per face (parented to the footage, follows position and tilt, Face Height slider), animated face masks, pixelate/blur, or a new vertical (9:16) comp that follows the largest face. Returns a check image with labelled boxes |

Search setup: `npm run setup-media -- --search` (adds PyTorch and open_clip, about 3 GB). The search model (about 800 MB) and the face model (about 300 KB) download on first use. Indexing runs on the GPU; searching takes milliseconds.

### Markers and audio

| Tool | What it does |
|---|---|
| `add-marker`, `add-markers-bulk` | Composition or layer markers |
| `set-audio-levels`, `get-audio-info` | Audio levels and source info |
| `analyze-audio-waveform` | WAV analysis (PCM 8/16/24/32-bit, float, extensible) with peak detection |

### Scripting and diagnostics

| Tool | What it does |
|---|---|
| `execute-script` | Run raw ExtendScript. Off by default (see below) |
| `get-results` | Read the last result; only needed after a timeout |

## Example workflows

**Start from scratch:** `new-project` with `savePath: "D:/Work/Promo/promo.aep"` → `import-footage` with `folderPath: "D:/Work/Promo/footage"`, `projectFolder: "Footage"` → `create-composition` → `import-footage` again with `addToComp` and `sequenceInComp` to lay clips end to end.

**Audio to markers:** `get-audio-info` → `analyze-audio-waveform` with the `sourceFilePath` → `add-markers-bulk` with the returned `peakTimes`.

**Animate a shape:** `draw` with a path and `writeOn`, or `add-layer` (shape) → `add-property` → `set-property` with `keyframes` and `keyframeOptions: { easyEase: true }` → `preview` with a `range` to check the motion.

**Track and attach:** `preview` with `grid: true` to find the feature's comp coordinates → `track` with those `points` → parent a layer to the created null, or use `apply: { mode: "property", layerName: "Logo", path: "Transform/Position" }`. Four corners with `mode: "cornerPin"` replace a screen.

**Rotoscope:** `preview` frames with `grid` → `roto-mask` with the outline at key times, or `track` a few edge points with `apply: { mode: "mask" }`.

**3D shot:** `setup-3d` with `make3d: "all"`, a camera with `depthOfField` and `focusLayer`, and `cameraMove: { type: "orbit", amount: 30 }` → `preview` with a `range`.

**Anything without a dedicated tool:** `get-attributes` on the object to see its settings and methods → `set-attributes` or `call-method`. For menu-only features, `set-selection` then `run-menu-command`.

**Try options:** `try-change` with two or three variations, compare the frames, then run the winner with `keep: true`.

**Captions:** `import-footage` with `addToComp` → `get-subtitles` with the new layer and `apply: { mode: "captions" }` → `preview` to check the look.

**Cut to music:** `detect-beats` on the music layer with `apply: { mode: "markers", which: "downbeats" }` → use the times to trim, split or keyframe layers.

**Make a video like a reference:** use the `recreate-style` prompt, or ask: "Make a video like D:/ref/inspo.mp4 with my clips in D:/footage/trip". The assistant runs `analyze-video`, `analyze-clips` and `detect-beats`, plans the shot list, calls `build-edit`, then refines the look and checks it with `preview`.

**Edit from a scenepack:** `index-footage` on the folder once → `search-footage` per idea ("slow-motion hair flip", dialogue "I'm not going back", or `similarTo` a frame of the reference) with `exclude` for shots already used → `build-edit` with the chosen in/out times.

**Faces:** `track-faces` on a footage layer with `apply: { mode: "null" }` and parent captions or stickers to the face null; `mode: "blur"` to hide faces; `mode: "reframe"` to make a 9:16 version that follows the speaker.

**Reuse motion:** `save-animation` from a finished layer, then `apply-animation` to other layers with `timeOffset` to stagger them.

## Configuration

Environment variables for the MCP server:

| Variable | Default | Purpose |
|---|---|---|
| `AE_MCP_TIMEOUT_MS` | `60000` | How long a tool waits for a result |
| `AE_MCP_PICKUP_TIMEOUT_MS` | `15000` | How long to wait for the panel to pick up a command |
| `AE_MCP_RENDER_TIMEOUT_MS` | `3600000` | Timeout for `add-to-render-queue` with `render: true` |
| `AE_MCP_BRIDGE_DIR` | `Documents/ae-mcp-bridge` | Folder shared with the panel (the real Documents folder is detected, including OneDrive) |
| `AE_MCP_ANIMATION_DIR` | `<bridge folder>/animations` | Animation library folder |
| `AE_MCP_ALLOW_RAW_SCRIPTS` | off | Set to `1` to offer `execute-script` |
| `AE_MCP_PYTHON` | `.venv-media` | Python with faster-whisper and librosa, if not using `npm run setup-media` |
| `AE_MCP_SEARCH_MODEL` | `siglip-b16` | Image-search model for index/search: `siglip-b16`, `clip-b32` (faster) or `clip-l14` (more accurate). Changing it needs a re-index |
| `AE_MCP_FFMPEG` | `ffmpeg` on PATH | ffmpeg executable (ffprobe is looked for next to it) |
| `AE_MCP_AFTERFX` | found from the running After Effects | AfterFX.exe used to restart the bridge if a dialog stopped it |

`execute-script` also needs **Allow raw ExtendScript** ticked in the bridge panel (Window > mcp-bridge-auto.jsx), so arbitrary code never runs without both switches. Everything else runs without the panel.

## Project layout

- `src/index.ts` - MCP server and tool definitions
- `src/bridge.ts` - command and result exchange with the panel
- `src/wav.ts` - WAV analysis
- `src/presets.ts` - preset discovery
- `src/image.ts` - PNG decode/encode, resizing, grids, markers and contact sheets (no native dependencies)
- `src/tracker.ts` - point tracker (normalized cross-correlation with sub-pixel refinement)
- `src/expressions.ts` - expression presets
- `src/footage.ts` - footage index and search ranking
- `src/video.ts` - edit analysis: cut/dissolve/fade detection, camera motion, look, contact sheets
- `src/media.ts` - subtitles (SRT/VTT, ffprobe/ffmpeg) and the Python helper runner
- `src/scripts/media_tools.py` - speech-to-text (faster-whisper), beat detection (librosa), face tracking (OpenCV) and image search (open_clip)
- `setup-media.js` - sets up the Python environment for those
- `src/scripts/mcp-bridge-auto.jsx` - the After Effects bridge (ExtendScript): startup script and optional panel
- `install-bridge.js` - installer (`--system` also installs into the application's Startup folder)
- `test/` - tests (`node:test`)

## Development

```bash
npm run build          # compile and copy the panel to build/
npm test               # build and run the tests
npm run install-bridge # reinstall the panel after changing it
```

After changing the panel, reinstall it and restart After Effects. The server and panel are versioned together; update both.

The tests check the panel's syntax and command table, avoid ES5+ features ExtendScript lacks, and run the real server against a fake bridge. They do not run After Effects.

## Troubleshooting

**"After Effects did not pick up the command"**
- After Effects was not restarted after installing, or your version ignores the per-user Startup folder: run `npm run install-bridge -- --system` or open **Window > mcp-bridge-auto.jsx** once and dock it.
- The scripting preference above is off, or After Effects was not restarted after turning it on.
- A dialog is open in After Effects; close it.

**The panel is not in the Window menu**
- Run `npm run install-bridge` again and restart After Effects.
- Or open it once with **File > Scripts > Run Script File...** and choose `build/scripts/mcp-bridge-auto.jsx`.

**A tool timed out**
- The command may still finish. Call `get-results` and compare `_requestId` with the ID in the timeout message.
- Raise `AE_MCP_TIMEOUT_MS` for long operations.

**The server does not start**
- Run `npm run build` and check the path in your MCP client settings.

**Undoing a change**
- Use Edit > Undo in After Effects or the `undo` tool. Each command is one step named `MCP: <command>`.

## Upgrading from 2.0

- The bridge starts by itself; the **Auto-run commands** checkbox is gone. Run `npm run install-bridge` again and restart After Effects.
- `render-frame-preview` is now `preview`. `get-layers` and `get-layer-clip-frames` are covered by `describe-comp`; the `create-*-layer` tools by `add-layer`; `setLayerKeyframe`, `setLayerExpression` and `set-effect-keyframe` by `set-property` and `expression`; `search-presets` by `list-presets` with `query`; `run-script` by `batch`. `run-bridge-test` is gone.
- Shared notes on addressing, paths and values are sent once as server instructions instead of in every tool.

## Upgrading from 1.x

- Tools now wait for results; `get-results` is only needed after a timeout.
- Removed duplicates: `add-any-effect`, `mcp_aftereffects_applyEffect`, `mcp_aftereffects_applyEffectTemplate` and `mcp_aftereffects_get_effects_help` (use `apply-effect`, `apply-effect-template` and `get-help`). `test-animation` is replaced by `set-property`.
- Without a composition argument, the active composition is used (1.x used project item 1).
- Layer tools need a layer argument (1.x silently used layer 1).
- Reinstall the bridge panel and restart After Effects; the 2.0 server needs the 2.0 panel.

## License

MIT. See `LICENSE`.

## Inspo

https://github.com/Dakkshin/after-effects-mcp

I took the base code from them but added a lot
