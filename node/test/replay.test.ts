import assert from "node:assert/strict";
import { test } from "node:test";
import { formatResults, replay, summarize } from "../src/replay.ts";
import type { Output, Trace } from "../src/trace.ts";

const node = (code: string) => [process.execPath, "-e", code];

const trace = (out: Partial<Output>, header = {}): Trace => ({
  header: { type: "header", v: 1, kind: "cli", cmd: ["original"], env: {}, timeout_ms: 10_000, ...header },
  cases: [{ type: "case", id: "c1", args: ["x"], stdin: "in", out: { exit: 0, stdout: "", stderr: "", ...out } }],
});

test("a port with the same output passes", () => {
  const port = node('process.stdout.write(process.argv[1] + require("fs").readFileSync(0))');
  assert.deepEqual(replay(trace({ stdout: "xin" }), port), [{ id: "c1", pass: true, diffs: [] }]);
});

test("exit code, stdout and stderr are each compared", () => {
  const port = node('process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 1');
  assert.deepEqual(replay(trace({}), port), [
    {
      id: "c1",
      pass: false,
      diffs: [
        { field: "exit", expected: 0, actual: 1 },
        { field: "stdout", expected: "", actual: "out" },
        { field: "stderr", expected: "", actual: "err" },
      ],
    },
  ]);
});

test("a crash cannot pass as an expected exit 1 unless stderr is ignored", () => {
  const port = node('process.stderr.write("blood failure: app.Bad\\n"); process.exitCode = 1');
  const expected = trace({ exit: 1, stderr: "app: bad input\n" });
  assert.equal(summarize(replay(expected, port)).pass, false);
  assert.equal(summarize(replay(expected, port, { ignoreStderr: true })).pass, true);
});

test("exit 101 fails even when the original exits 101 too", () => {
  const [result] = replay(trace({ exit: 101 }), node("process.exitCode = 101"));
  assert.deepEqual(result, { id: "c1", pass: false, fault: "trapped (exit 101)", diffs: [] });
});

test("a port that hangs fails its case after the recorded timeout", () => {
  const [result] = replay(trace({}, { timeout_ms: 100 }), ["sh", "-c", "sleep 30"]);
  assert.deepEqual(result, { id: "c1", pass: false, fault: "timed out after 100 ms", diffs: [] });
});

test("the port sees the recorded env", () => {
  const port = node("process.stdout.write(process.env.BLOODIFY_TEST_TZ)");
  const recorded = trace({ stdout: "UTC" }, { env: { BLOODIFY_TEST_TZ: "UTC" } });
  assert.equal(summarize(replay(recorded, port)).pass, true);
});

test("the report names only the failed cases, and shows where outputs differ", () => {
  const expected = "a".repeat(30) + "b" + "c".repeat(80);
  assert.equal(
    formatResults([
      { id: "c1", pass: true, diffs: [] },
      {
        id: "c2",
        name: "two\nlines",
        pass: false,
        fault: "trapped (exit 101)",
        diffs: [
          { field: "exit", expected: 0, actual: 101 },
          { field: "stdout", expected, actual: "a".repeat(30) },
          { field: "stderr", expected: "", actual: { b64: "/w==" } },
        ],
      },
    ]),
    `FAIL c2 "two\\nlines": trapped (exit 101)
  exit: expected 0, got 101
  stdout: differs at character 30
    expected ..."${"a".repeat(20)}b${"c".repeat(59)}"...
    got      ..."${"a".repeat(20)}"
  stderr: differs at character 0
    expected ""
    got      "b64:/w=="
2 cases, 1 failed`,
  );
});
