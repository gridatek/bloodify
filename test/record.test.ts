import assert from "node:assert/strict";
import { test } from "node:test";
import { record } from "../src/record.ts";

const options = (code: string, timeout_ms = 10_000) => ({
  cmd: [process.execPath, "-e", code],
  env: { TZ: "UTC" },
  timeout_ms,
});
const input = (...args: string[]) => ({ args, stdin: "in" });

test("stable cases are recorded in order", () => {
  const opts = options("console.log(process.argv[1]); process.exitCode = 4");
  const { trace, rejected } = record([input("a"), input("b")], opts);
  assert.deepEqual(rejected, []);
  assert.deepEqual(trace, {
    header: { type: "header", v: 1, kind: "cli", ...opts },
    cases: [
      { type: "case", id: "c1", args: ["a"], stdin: "in", out: { exit: 4, stdout: "a\n", stderr: "" } },
      { type: "case", id: "c2", args: ["b"], stdin: "in", out: { exit: 4, stdout: "b\n", stderr: "" } },
    ],
  });
});

test("unstable output is rejected, and the message names the stream", () => {
  const code = 'if (process.argv[1] === "rnd") { console.log(process.pid); console.error(process.pid) }';
  const { trace, rejected } = record([input("ok"), input("rnd")], options(code));
  assert.deepEqual(rejected, ["c2: unstable stdout, stderr"]);
  assert.deepEqual(trace.cases.map((c) => c.id), ["c1"]);
});

test("a case that never exits is rejected", () => {
  const { rejected } = record([input()], options("setInterval(() => {}, 1000)", 200));
  assert.deepEqual(rejected, ["c1: timed out after 200 ms"]);
});

test("a case that exits 101 is rejected, since replay would always fail it", () => {
  const { trace, rejected } = record([input("0"), input("101")], options("process.exitCode = Number(process.argv[1])"));
  assert.deepEqual(rejected, ["c2: exits 101, which replay always fails as a Blood trap"]);
  assert.deepEqual(trace.cases.map((c) => c.id), ["c1"]);
});
