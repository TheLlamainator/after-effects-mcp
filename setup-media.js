#!/usr/bin/env node
// Sets up the optional speech-to-text and beat-detection tools: a private Python environment
// (.venv-media) with faster-whisper and librosa, plus CUDA libraries when an NVIDIA GPU is present.
// Usage: npm run setup-media [-- --search] [-- --cpu] [-- --python <path to python>]
//   --search also installs PyTorch and open_clip for search-footage (about 3 GB).
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const venv = path.join(root, '.venv-media');
const isWindows = process.platform === 'win32';
const venvPython = isWindows ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');
const argv = process.argv.slice(2);
const cpuOnly = argv.includes('--cpu');
const withSearch = argv.includes('--search');
const pythonArg = argv.includes('--python') ? argv[argv.indexOf('--python') + 1] : undefined;

function works(cmd, args) {
  const r = spawnSync(cmd, [...args, '-c', 'import sys; print(sys.version_info[:2] >= (3, 9) and sys.version_info[:2] <= (3, 13))'], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === 'True';
}

function findPython() {
  if (pythonArg) return [pythonArg, []];
  const candidates = isWindows
    ? [['py', ['-3.12']], ['py', ['-3.11']], ['py', ['-3.10']], ['python', []]]
    : [['python3.12', []], ['python3.11', []], ['python3.10', []], ['python3', []]];
  for (const [cmd, args] of candidates) {
    if (works(cmd, args)) return [cmd, args];
  }
  return null;
}

function hasNvidiaGpu() {
  if (cpuOnly || process.platform === 'darwin') return false;
  return spawnSync('nvidia-smi', ['-L'], { encoding: 'utf8' }).status === 0;
}

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit' });
}

if (!fs.existsSync(venvPython)) {
  const python = findPython();
  if (!python) {
    console.error('Python 3.9 to 3.13 was not found. Install it from python.org, or pass --python <path>.');
    process.exit(1);
  }
  run(python[0], [...python[1], '-m', 'venv', venv]);
}

const gpu = hasNvidiaGpu();
const packages = ['faster-whisper>=1.1', 'librosa>=0.10', 'soundfile', 'opencv-python-headless>=4.8'];
if (gpu) {
  packages.push('nvidia-cublas-cu12', 'nvidia-cudnn-cu12==9.*');
}
run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip']);
run(venvPython, ['-m', 'pip', 'install', '--upgrade', ...packages]);
if (withSearch) {
  const torchArgs = ['-m', 'pip', 'install', 'torch', 'torchvision'];
  if (gpu) torchArgs.push('--index-url', 'https://download.pytorch.org/whl/cu126');
  run(venvPython, torchArgs);
  run(venvPython, ['-m', 'pip', 'install', 'open_clip_torch', 'timm', 'transformers', 'sentencepiece']);
}

const check = spawnSync(venvPython, [path.join(root, 'src', 'scripts', 'media_tools.py'), 'check'], { encoding: 'utf8' });
console.log(check.stdout.trim());
console.log('\nDone. Speech-to-text models download on first use (large-v3 is about 3 GB) into the Hugging Face cache.');
console.log('Restart your MCP client so the server picks up the environment.');
