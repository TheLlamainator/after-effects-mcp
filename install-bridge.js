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

function collectDestinations() {
  const destinations = [];
  for (const install of findInstalls()) {
    const scripts = isMac ? path.join(install, 'Scripts') : path.join(install, 'Support Files', 'Scripts');
    destinations.push(path.join(scripts, 'ScriptUI Panels', SCRIPT_NAME));
  }
  for (const scripts of userScriptRoots()) {
    destinations.push(path.join(scripts, SCRIPT_NAME));
    destinations.push(path.join(scripts, 'ScriptUI Panels', SCRIPT_NAME));
  }
  return [...new Set(destinations)];
}

function copyDirect(destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(sourceScript, destination);
}

function copyElevated(destination) {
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
  console.log('3. Restart After Effects');
  console.log(`4. Open the bridge panel: Window > ${SCRIPT_NAME}`);
}

function main() {
  if (!fs.existsSync(sourceScript)) {
    console.error(`Bridge script not found at ${sourceScript}. Run "npm run build" first.`);
    process.exit(1);
  }

  const destinations = collectDestinations();
  if (destinations.length === 0) {
    console.error('Could not find an After Effects installation or user script folder.');
    console.error(`Copy ${sourceScript} into your After Effects "Scripts/ScriptUI Panels" folder manually.`);
    process.exit(1);
  }

  const installed = [];
  const failed = [];
  for (const destination of destinations) {
    try {
      try {
        copyDirect(destination);
      } catch (error) {
        const needsAdmin = error && (error.code === 'EACCES' || error.code === 'EPERM');
        const isSystemFolder = isMac ? destination.startsWith('/Applications') : /program files/i.test(destination);
        // Only escalate for the application folder, and only if no user folder is available.
        if (!needsAdmin || !isSystemFolder || userScriptRoots().length > 0) {
          throw error;
        }
        copyElevated(destination);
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
