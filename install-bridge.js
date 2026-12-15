#!/usr/bin/env node
// Copies the MCP bridge panel (mcp-bridge-auto.jsx) into After Effects' script folders.
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const SCRIPT_NAME = 'mcp-bridge-auto.jsx';
const STARTUP_NAME = 'mcp-bridge-startup.jsx';
const wantSystem = process.argv.includes('--system');
const sourceScript = path.join(__dirname, 'build', 'scripts', SCRIPT_NAME);

function childDirs(parent, prefix = '') {
  try {
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
      .map((entry) => path.join(parent, entry.name));
  } catch {
    return [];
  }
}

/** Installed After Effects application folders, found by name so new versions work without changes. */
function findInstalls() {
  if (isMac) {
    return childDirs('/Applications', 'Adobe After Effects');
  }
  if (isWindows) {
    return childDirs(path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Adobe'), 'Adobe After Effects');
  }
  return [];
}

/** Per-user script folders, one per After Effects version that has been run. These need no admin rights. */
function userScriptRoots() {
  const prefsRoot = isMac
    ? path.join(os.homedir(), 'Library', 'Preferences', 'Adobe', 'After Effects')
    : isWindows
      ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Adobe', 'After Effects')
      : null;
  if (!prefsRoot) {
    return [];
  }
  // Only version folders such as "25.6" or "26.0"; the same parent also holds "Logs" and similar.
  return childDirs(prefsRoot)
    .filter((versionDir) => /^\d+(\.\d+)*$/.test(path.basename(versionDir)))
    .map((versionDir) => path.join(versionDir, 'Scripts'));
}

// A startup copy runs the bridge without a panel as soon as After Effects starts.
function makeStartupCopy() {
  const source = fs.readFileSync(sourceScript, 'utf8').replace(/^\uFEFF/, '');
  const target = path.join(path.dirname(sourceScript), STARTUP_NAME);
  fs.writeFileSync(target, '\uFEFF// Starts the MCP bridge without a panel when After Effects launches.\r\nvar AE_MCP_HEADLESS = true;\r\n' + source);
  return target;
}

function collectDestinations(startupScript) {
  const destinations = [];
  for (const install of findInstalls()) {
    const scripts = isMac ? path.join(install, 'Scripts') : path.join(install, 'Support Files', 'Scripts');
    destinations.push({ source: sourceScript, target: path.join(scripts, 'ScriptUI Panels', SCRIPT_NAME), system: true });
    if (wantSystem) {
      destinations.push({ source: startupScript, target: path.join(scripts, 'Startup', STARTUP_NAME), system: true });
    }
  }
  for (const scripts of userScriptRoots()) {
    destinations.push({ source: sourceScript, target: path.join(scripts, SCRIPT_NAME) });
    destinations.push({ source: sourceScript, target: path.join(scripts, 'ScriptUI Panels', SCRIPT_NAME) });
    destinations.push({ source: startupScript, target: path.join(scripts, 'Startup', STARTUP_NAME) });
  }
  const seen = new Set();
  return destinations.filter((d) => !seen.has(d.target) && seen.add(d.target));
}

function copyDirect(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
}

function copyElevated(sourceScript, destination) {
  if (isMac) {
    execFileSync('sudo', ['mkdir', '-p', path.dirname(destination)], { stdio: 'inherit' });
    execFileSync('sudo', ['cp', sourceScript, destination], { stdio: 'inherit' });
    return;
  }
  // Windows: ask for admin rights through UAC for Program Files.
  const quote = (s) => `'${s.replace(/'/g, "''")}'`;
  const inner = `New-Item -ItemType Directory -Force -Path ${quote(path.dirname(destination))} | Out-Null; ` +
    `Copy-Item -Force -Path ${quote(sourceScript)} -Destination ${quote(destination)}`;
  const encoded = Buffer.from(inner, 'utf16le').toString('base64');
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Start-Process PowerShell -Verb RunAs -Wait -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'`,
  ], { stdio: 'inherit' });
}

function printNextSteps() {
  console.log('\nNext steps:');
  console.log('1. Open After Effects');
  console.log(`2. ${isMac ? 'After Effects > Settings' : 'Edit > Preferences'} > Scripting & Expressions:`);
  console.log('   enable "Allow Scripts to Write Files and Access Network"');
  console.log('3. Restart After Effects. The bridge starts by itself (Startup script); no panel or clicks needed.');
  console.log(`   Optional: Window > ${SCRIPT_NAME} shows a dockable log panel.`);
  console.log('   If the bridge does not answer without the panel, run: npm run install-bridge -- --system');
}

function main() {
  if (!fs.existsSync(sourceScript)) {
    console.error(`Bridge script not found at ${sourceScript}. Run "npm run build" first.`);
    process.exit(1);
  }

  const destinations = collectDestinations(makeStartupCopy());
  if (destinations.length === 0) {
    console.error('Could not find an After Effects installation or user script folder.');
    console.error(`Copy ${sourceScript} into your After Effects "Scripts/ScriptUI Panels" folder manually.`);
    process.exit(1);
  }

  const installed = [];
  const failed = [];
  for (const { source, target: destination, system } of destinations) {
    try {
      try {
        copyDirect(source, destination);
      } catch (error) {
        const needsAdmin = error && (error.code === 'EACCES' || error.code === 'EPERM');
        // Escalate for the application folder only with --system, or when no user folder exists.
        if (!needsAdmin || !system || (!wantSystem && userScriptRoots().length > 0)) {
          throw error;
        }
        copyElevated(source, destination);
      }
      installed.push(destination);
    } catch (error) {
      failed.push({ destination, error: error.message });
    }
  }

  if (installed.length === 0) {
    console.error('Installation failed:');
    for (const f of failed) {
      console.error(`- ${f.destination}: ${f.error}`);
    }
    console.error(`\nCopy ${sourceScript} into an After Effects "Scripts/ScriptUI Panels" folder manually.`);
    process.exit(1);
  }

  console.log('Bridge script installed to:');
  for (const target of installed) {
    console.log(`- ${target}`);
  }
  if (failed.length > 0) {
    console.log('\nSkipped (no permission; fine as long as one folder above worked):');
    for (const f of failed) {
      console.log(`- ${f.destination}`);
    }
  }
  printNextSteps();
}

main();
