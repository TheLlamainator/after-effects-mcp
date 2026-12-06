import { execFileSync } from "child_process";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** How long to wait for After Effects to finish a command. */
export const DEFAULT_TIMEOUT_MS = envNumber("AE_MCP_TIMEOUT_MS", 60_000);
/** How long a command may stay unclaimed before we decide the bridge panel is not running. */
export const PICKUP_TIMEOUT_MS = envNumber("AE_MCP_PICKUP_TIMEOUT_MS", 15_000);
/** Timeout for renders started through add-to-render-queue. */
export const RENDER_TIMEOUT_MS = envNumber("AE_MCP_RENDER_TIMEOUT_MS", 60 * 60_000);

const POLL_MS = 100;
const PROGRESS_EVERY_MS = 2_000;

/**
 * The bridge panel writes to Folder.myDocuments, which on Windows can be redirected
 * (for example to OneDrive). Ask the registry for the real Documents folder.
 */
function resolveDocumentsDir(): string {
  const fallback = path.join(os.homedir(), "Documents");
  if (process.platform !== "win32") {
    return fallback;
  }
  try {
    const output = execFileSync(
      "reg",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders", "/v", "Personal"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3_000, windowsHide: true },
    );
    const match = output.match(/Personal\s+REG_(?:EXPAND_)?SZ\s+(.+)/);
    if (match) {
      const expanded = match[1].trim().replace(/%([^%]+)%/g, (_, name: string) => process.env[name] ?? `%${name}%`);
      if (!expanded.includes("%") && fs.existsSync(expanded)) {
        return expanded;
      }
    }
  } catch {
    // Fall back to the default location.
  }
  return fallback;
}

export const BRIDGE_DIR = process.env.AE_MCP_BRIDGE_DIR || path.join(resolveDocumentsDir(), "ae-mcp-bridge");
export const COMMAND_FILE = path.join(BRIDGE_DIR, "ae_command.json");
export const RESULT_FILE = path.join(BRIDGE_DIR, "ae_mcp_result.json");

export function ensureBridgeDir(): void {
  fs.mkdirSync(BRIDGE_DIR, { recursive: true });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Write via a temp file and rename, so the bridge never reads a half-written command. */
async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (error) {
      // On Windows the rename fails while After Effects has the target open; retry briefly.
      if (attempt >= 20) {
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        throw error;
      }
      await sleep(25);
    }
  }
}

function readJson(filePath: string): Record<string, unknown> | null {
  try {
    const text = fs.readFileSync(filePath, "utf8").replace(/^﻿/, "");
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export class BridgeError extends Error {}

export interface BridgeResult {
  /** The result object written by the bridge, without the bridge's bookkeeping fields. */
  data: Record<string, unknown>;
  /** True when the bridge reported a failure. */
  isError: boolean;
  requestId: string;
  durationMs?: number;
}

export interface SendOptions {
  timeoutMs?: number;
  /** Called every couple of seconds while waiting, so callers can send MCP progress notifications. */
  onProgress?: (elapsedMs: number, state: string) => void | Promise<void>;
}

export function isErrorResult(data: Record<string, unknown>): boolean {
  return data.status === "error" || data.success === false || (data.error !== undefined && data.status === undefined);
}

function stripBookkeeping(data: Record<string, unknown>): Record<string, unknown> {
  const { _requestId, _commandExecuted, _responseTimestamp, _durationMs, ...rest } = data;
  return rest;
}

// The bridge handles one command file at a time, so commands are sent one after another.
let queue: Promise<unknown> = Promise.resolve();

export function sendCommand(command: string, args: Record<string, unknown> = {}, options: SendOptions = {}): Promise<BridgeResult> {
  const run = () => runCommand(command, args, options);
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function runCommand(command: string, args: Record<string, unknown>, options: SendOptions): Promise<BridgeResult> {
  ensureBridgeDir();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const id = randomUUID();
  const commandData = {
    id,
    command,
    args,
    timestamp: new Date().toISOString(),
    timestampMs: Date.now(),
    status: "pending",
  };
  await writeFileAtomic(COMMAND_FILE, JSON.stringify(commandData, null, 2));

  const start = Date.now();
  let lastProgress = start;
  let pickedUp = false;

  while (true) {
    await sleep(POLL_MS);
    const elapsed = Date.now() - start;

    const result = readJson(RESULT_FILE);
    if (result && result._requestId === id) {
      return {
        data: stripBookkeeping(result),
        isError: isErrorResult(result),
        requestId: id,
        durationMs: typeof result._durationMs === "number" ? result._durationMs : undefined,
      };
    }

    if (!pickedUp) {
      const current = readJson(COMMAND_FILE);
      if (current && current.id === id && current.status !== "pending") {
        pickedUp = true;
      } else if (elapsed > PICKUP_TIMEOUT_MS) {
        // Withdraw the command so the panel does not run it later by surprise.
        await writeFileAtomic(COMMAND_FILE, JSON.stringify({ ...commandData, status: "cancelled" }, null, 2)).catch(() => undefined);
        throw new BridgeError(
          `After Effects did not pick up '${command}' within ${Math.round(PICKUP_TIMEOUT_MS / 1000)} s. ` +
          `It may still be busy with an earlier command or a modal dialog. Otherwise, make sure After Effects is running, ` +
          `the "MCP Bridge Auto" panel is open with "Auto-run commands" ticked, ` +
          `and "Allow Scripts to Write Files and Access Network" is enabled. Bridge folder: ${BRIDGE_DIR}`,
        );
      }
    }

    if (elapsed > timeoutMs) {
      throw new BridgeError(
        `'${command}' is still running in After Effects after ${Math.round(timeoutMs / 1000)} s. ` +
        `It may still finish: call get-results later and look for _requestId ${id}. ` +
        `Raise AE_MCP_TIMEOUT_MS for slow operations.`,
      );
    }

    if (options.onProgress && Date.now() - lastProgress >= PROGRESS_EVERY_MS) {
      lastProgress = Date.now();
      try {
        await options.onProgress(elapsed, pickedUp ? "running in After Effects" : "waiting for the bridge panel");
      } catch {
        // Progress is best effort.
      }
    }
  }
}

/** The raw contents of the last result the bridge wrote, with a note when it looks old. */
export function readLastResult(): string {
  if (!fs.existsSync(RESULT_FILE)) {
    return JSON.stringify({ status: "error", message: `No result file yet at ${RESULT_FILE}. Run a command first.` });
  }
  const stats = fs.statSync(RESULT_FILE);
  const content = fs.readFileSync(RESULT_FILE, "utf8").replace(/^﻿/, "");
  const ageSeconds = Math.round((Date.now() - stats.mtimeMs) / 1000);
  if (ageSeconds > 30) {
    return JSON.stringify({
      warning: `This result is ${ageSeconds} s old. If you expected a newer one, check that the MCP Bridge Auto panel is open.`,
      lastModified: stats.mtime.toISOString(),
      result: readJson(RESULT_FILE) ?? content,
    });
  }
  return content;
}
