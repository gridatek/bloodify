import assert from "node:assert/strict";
import { test } from "node:test";
import { prompt } from "../src/port.ts";
import type { Trace } from "../src/trace.ts";

test("the task has the failure only after the first round", () => {
  const trace: Trace = { header: { type: "header", v: 1, kind: "cli", cmd: ["node", "a b.mjs"], env: {}, timeout_ms: 1 }, cases: [] };
  const first = prompt(trace, "t.jsonl", "my port", undefined);
  assert.match(first, /\nOriginal command: \["node","a b.mjs"\]\n.*: t\.jsonl\n.*: my port\n/);
  assert.doesNotMatch(first, /last check/);
  assert.equal(prompt(trace, "t.jsonl", "my port", "FAIL x"), `${first}\nThe last check failed:\n\nFAIL x\n`);
});
