import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const bridgeSource = fs.readFileSync(new URL("../src/scripts/mcp-bridge-auto.jsx", import.meta.url), "utf8").replace(/^﻿/, "");
const serverSource = fs.readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");

function commandTable() {
  const block = bridgeSource.match(/var COMMANDS = \{([\s\S]*?)\};/);
  assert.ok(block, "COMMANDS table not found");
  return Object.fromEntries([...block[1].matchAll(/(\w+):\s*(\w+)/g)].map((m) => [m[1], m[2]]));
}

test("bridge script is syntactically valid JavaScript", () => {
  assert.doesNotThrow(() => new Function(bridgeSource));
});

test("every bridge command maps to a defined function", () => {
  for (const [command, fn] of Object.entries(commandTable())) {
    assert.match(bridgeSource, new RegExp(`function ${fn}\\(`), `${command} -> ${fn} is not defined`);
  }
});

test("every command the server sends exists in the bridge", () => {
  const commands = new Set(Object.keys(commandTable()));
  const sent = new Set([
    ...[...serverSource.matchAll(/command: "(\w+)"/g)].map((m) => m[1]),
    ...[...serverSource.matchAll(/sendCommand\("(\w+)"/g)].map((m) => m[1]),
  ]);
  const runScript = serverSource.match(/const RUN_SCRIPT_COMMANDS = \[([\s\S]*?)\]/);
  assert.ok(runScript);
  for (const m of runScript[1].matchAll(/"(\w+)"/g)) {
    sent.add(m[1]);
  }
  const batch = serverSource.match(/const BATCH_COMMANDS = \[([\s\S]*?)\]/);
  assert.ok(batch);
  for (const m of batch[1].matchAll(/"(\w+)"/g)) {
    sent.add(m[1]);
  }
  assert.ok(sent.size > 30);
  for (const name of sent) {
    assert.ok(commands.has(name), `server sends '${name}' but the bridge has no such command`);
  }
});

test("bridge avoids ES5+ APIs that ExtendScript lacks", () => {
  const forbidden = [/\bDate\.now\(/, /\.forEach\(/, /\.map\(/, /\.filter\(/, /\bArray\.isArray\(/, /\.trim\(\)/, /\blet\s+\w+\s*=/, /\bconst\s+\w+\s*=/, /=>/];
  for (const pattern of forbidden) {
    assert.doesNotMatch(bridgeSource, pattern, `bridge uses ${pattern}`);
  }
});
