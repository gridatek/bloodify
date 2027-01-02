import assert from "node:assert/strict";
import { test } from "node:test";
import { prompt } from "../src/port.ts";
import type { Trace } from "../src/trace.ts";

const trace: Trace = { header: { type: "header", v: 1, kind: "cli", cmd: ["node", "a b.mjs"], env: {}, timeout_ms: 1 }, cases: [] };
const options = { trace, file: "t.jsonl", port: "my port", rounds: 5, agent: [], ignoreStderr: false, allow: [] };

test("the task has the failure only when there is one", () => {
  const first = prompt(options, undefined);
  assert.match(first, /\nOriginal command: \["node","a b.mjs"\]\n.*: t\.jsonl\n.*: my port\n/);
  assert.doesNotMatch(first, /last check/);
  assert.equal(prompt(options, "FAIL x"), `${first}\nThe last check failed:\n\nFAIL x\n`);
});

test("the task says what is allowed and what is compared", () => {
  const strict = prompt(options, undefined);
  assert.match(strict, /same stdout and stderr as/);
  assert.match(strict, /\.Scheduler\. The user also allows: nothing\. Only the user can allow more\./);
  assert.match(strict, /with the folder\. It runs/);
  const loose = prompt({ ...options, ignoreStderr: true, allow: ["Fs", "Net"] }, undefined);
  assert.match(loose, /same stdout as the original, and exit with the same code\. Its stderr is not compared\.\n/);
  assert.match(loose, /The user also allows: Fs, Net\. Only the user can allow more\./);
  assert.match(loose, /with the folder, and --allow Fs --allow Net --ignore stderr\. It runs/);
});
