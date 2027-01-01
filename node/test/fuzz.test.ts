import assert from "node:assert/strict";
import { test } from "node:test";
import { formatFuzzed, formatInputs, fuzz, generate } from "../src/fuzz.ts";
import { record } from "../src/record.ts";
import type { Case, Input } from "../src/trace.ts";

const recorded = (args: string[], stdin: Input["stdin"]): Case => ({ type: "case", id: "c", args, stdin, out: { exit: 0, stdout: "", stderr: "" } });
const CASES = [recorded(["--max"], "v1.2\nbeta é\n"), recorded(["a b", "-x"], { b64: "/wBh" })];
const lines = (changeArgs: boolean, runs = 6, seed = 42) =>
  generate(CASES, { runs, seed, changeArgs }).map(({ input }) => JSON.stringify(input));

// blood/fuzz_tests.blood has the same lists. A seed in an old report means nothing once they change.
test("a seed always gives the same inputs", () => {
  assert.deepEqual(lines(false), [
    '{"args":["--max"],"stdin":"v1.2\\nbeta #é\\n"}',
    '{"args":["--max"],"stdin":{"b64":"/wBh"}}',
    '{"args":["a b","-x"],"stdin":{"b64":"///vu79hIP//AGE="}}',
    '{"args":["--max"],"stdin":"v1.2\\nbeta éé\\nbeta é"}',
    '{"args":["a b","-x"],"stdin":{"b64":"/wBhdjEuMgo="}}',
    '{"args":["--max"],"stdin":{"b64":"/zkwMDcxOTkyNTQ3NDA5OTNh/zkwMDcxOTkyNTQ3NDA5OTM="}}',
  ]);
  assert.deepEqual(lines(true), [
    '{"args":["--max"],"stdin":"v1.2\\nv1.2\\nbeta é\\n"}',
    '{"args":["a b","-x"],"stdin":{"b64":"/wBhYmV0YSDDqQo="}}',
    '{"args":["a b","-x"],"stdin":{"b64":"/wBhYQD/"}}',
    '{"args":["a b","-x"],"stdin":{"b64":"/wAAQQ=="}}',
    '{"args":["a b","--x"],"stdin":{"b64":"/wBB"}}',
    '{"args":["a b","-x"],"stdin":"v1.2\\n01 é\\n"}',
  ]);
  assert.notDeepEqual(lines(false, 6, 43), lines(false));
});

test("inputs are new and all different, and only --args makes new argument lists", () => {
  const seen = new Set(CASES.map(({ args, stdin }) => JSON.stringify({ args, stdin })));
  const argLists = new Set(CASES.map((c) => JSON.stringify(c.args)));
  for (const line of lines(false, 500)) {
    assert.ok(!seen.has(line), line);
    seen.add(line);
    assert.ok(argLists.has(JSON.stringify(JSON.parse(line).args)), line);
  }
  const changed = lines(true, 500).map((line) => JSON.parse(line).args as string[]);
  assert.ok(changed.some((args) => !argLists.has(JSON.stringify(args))));
  // No program can be given one.
  assert.ok(changed.flat().every((arg) => !arg.includes("\0")));
});

const sh = (script: string) => ["sh", "-c", script, "sh"];
function fuzzed(original: string, port: string, inputs: Input[], options = {}) {
  const { trace } = record(inputs, { cmd: sh(original), env: {}, timeout_ms: 10_000 });
  return fuzz({ trace, cmd: sh(port), runs: 40, seed: 1, changeArgs: false, ignoreStderr: false, ...options });
}

test("differing inputs are shortened, and listed once", () => {
  const got = fuzzed("cat", "tr b x", [{ args: [], stdin: "one\ntwo b\nthree\n" }]);
  assert.ok(got.differed > 10);
  assert.equal(got.matched + got.differed, 40);
  assert.deepEqual(got.differences[0], {
    input: { args: [], stdin: "b" },
    result: { id: "c1", pass: false, diffs: [{ field: "stdout", expected: "b", actual: "x" }] },
  });
  assert.equal(formatInputs(got).split('{"args":[],"stdin":"b"}\n').length, 2);
  assert.match(formatFuzzed(got), /^FAIL {"args":\[\],"stdin":"b"}\n {2}stdout: differs at character 0\n[^]* matched, \d+ differed, 0 skipped\nnote: some/);
});

test("an original that is unstable, hangs or exits 101 on an input is skipped", () => {
  const unstable = fuzzed('x=$(cat); case "$x" in a*) echo ok;; *) echo $$;; esac', "echo ok", [{ args: [], stdin: "a\n" }]);
  assert.ok(unstable.skipped.length > 0 && unstable.matched > 0);
  assert.deepEqual([...new Set(unstable.skipped)], ["unstable stdout"]);
  const traps = fuzzed('x=$(cat); case "$x" in a*) echo ok;; *) exit 101;; esac', "echo ok", [{ args: [], stdin: "a\n" }]);
  assert.equal(traps.skipped.length, unstable.skipped.length);
  assert.equal(traps.differed, 0);
});

test("an original that ignores stdin is pointed out, unless the arguments change too", () => {
  const inputs = [{ args: ["a"], stdin: "" }];
  const ignores = fuzzed("echo $1", "echo $1", inputs, { runs: 5 });
  assert.match(formatFuzzed(ignores), /^5 inputs: 5 matched, 0 differed, 0 skipped\nnote: the original did the same whatever/);
  assert.equal(fuzzed("echo $1", "echo $1", inputs, { runs: 5, changeArgs: true }).stdinMatters, true);
  assert.equal(fuzzed("cat", "cat", inputs, { runs: 5 }).stdinMatters, true);
});

test("a port that crashes fails, and --ignore stderr ignores stderr", () => {
  const inputs = [{ args: [], stdin: "a" }];
  assert.equal(fuzzed("cat", "cat; exit 101", inputs, { runs: 5 }).differed, 5);
  assert.equal(fuzzed("cat", "cat; echo warn >&2", inputs, { runs: 5 }).differed, 5);
  assert.equal(fuzzed("cat", "cat; echo warn >&2", inputs, { runs: 5, ignoreStderr: true }).differed, 0);
});
