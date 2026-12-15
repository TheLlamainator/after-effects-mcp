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
- **Sees its own work.** Renders frames as images, and previews a change (before/after) without keeping it.
- **One undo step per change.** Every command appears in Edit > Undo as `MCP: <command>`.
- **Reliable.** Each tool waits for its own result; no polling for results, no mixed-up replies.
- **Reusable motion.** Copy animation between layers or save it to a library and apply it later.
- **Audio-aware.** Analyze WAV files and turn peaks into markers.

## Requirements

- Adobe After Effects (tested paths cover 2025 and 2026 on Windows; macOS is supported by the installer)
- Node.js 18 or later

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

It copies the panel into your per-user After Effects script folders for every installed version, so no admin rights are needed.

3. Add the server to your MCP client (see below).

4. Restart After Effects, then open **Window > mcp-bridge-auto.jsx**. Keep the panel open with **Auto-run commands** ticked while you work.

5. Ask your assistant to run `check-bridge`. It should report the bridge and After Effects versions.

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
| `get-layers` | Detailed layer list for a composition |
| `get-selection` | Active comp, playhead, selected layers, properties and keyframes |
| `get-layer-clip-frames` | A layer's in/out points in frames |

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

### Previews and undo

| Tool | What it does |
|---|---|
| `render-frame-preview` | Render a frame and return it as an image |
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
| `create-text-layer`, `create-shape-layer`, `create-solid-layer`, `create-adjustment-layer` | New layers |
| `set-layer-properties` | Common layer settings in one call |
| `setLayerKeyframe`, `setLayerExpression` | Quick keyframe or expression on a layer property |
| `duplicate-layer`, `delete-layer`, `move-layer`, `set-layer-parent`, `precompose-layers`, `center-layers` | Layer operations |

### Effects and presets

| Tool | What it does |
|---|---|
| `apply-effect` | Add an effect by name or matchName, with optional settings |
| `apply-effect-template` | Ready-made looks (blur, glow, color balance, drop shadow, and more) |
| `list-layer-effects`, `list-available-effects` | Effects on a layer, or every effect installed |
| `set-effect-property`, `set-effect-keyframe`, `remove-effect` | Edit or remove effects |
| `apply-preset`, `list-presets`, `search-presets` | Animation presets (`.ffx`) |

### Animation library

| Tool | What it does |
|---|---|
| `copy-animation` | Copy keyframes, easing, expressions and effects from one layer to others |
| `save-animation`, `list-animations`, `apply-animation` | Keep named animations as JSON files and reuse them |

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
| `run-script` | Run a bridge command by name (compatibility) |
| `get-results` | Read the last result; only needed after a timeout |
| `run-bridge-test` | End-to-end test that applies two effects |

## Example workflows

**Start from scratch:** `new-project` with `savePath: "D:/Work/Promo/promo.aep"` → `import-footage` with `folderPath: "D:/Work/Promo/footage"`, `projectFolder: "Footage"` → `create-composition` → `import-footage` again with `addToComp` and `sequenceInComp` to lay clips end to end.

**Audio to markers:** `get-audio-info` → `analyze-audio-waveform` with the `sourceFilePath` → `add-markers-bulk` with the returned `peakTimes`.

**Animate a shape:** `create-shape-layer` → `add-property` (e.g. `ADBE Vector Filter - Trim`) → `set-property` with `keyframes` and `keyframeOptions: { easyEase: true }` → `render-frame-preview` to check.

**Anything without a dedicated tool:** `get-attributes` on the object to see its settings and methods → `set-attributes` or `call-method`. For menu-only features, `set-selection` then `run-menu-command`.

**Try options:** `try-change` with two or three variations, compare the frames, then run the winner with `keep: true`.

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

`execute-script` also needs **Allow raw ExtendScript** ticked in the bridge panel, so arbitrary code never runs without both switches.

## Project layout

- `src/index.ts` - MCP server and tool definitions
- `src/bridge.ts` - command and result exchange with the panel
- `src/wav.ts` - WAV analysis
- `src/presets.ts` - preset discovery
- `src/scripts/mcp-bridge-auto.jsx` - the After Effects bridge panel (ExtendScript)
- `install-bridge.js` - panel installer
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
- The panel is closed, or **Auto-run commands** is unticked.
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
