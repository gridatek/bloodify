import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BIN, ENTRY } from "./bloodify.ts";

const cwd = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(cwd, { recursive: true }));

function bloodify(args: string[], env = {}) {
  const r = spawnSync(BIN, [...ENTRY, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

writeFileSync(join(cwd, "in.jsonl"), '{"args":["a"],"stdin":"1"}\n{"args":["b"],"stdin":"2"}\n');
const recordTo = (out: string, ...rest: string[]) => bloodify(["record", "--inputs", "in.jsonl", "--out", out, ...rest]);

test("record then replay: 0 on a match, 1 on a mismatch", () => {
  assert.deepEqual(recordTo("t.jsonl", "--", "echo", "hi"), {
    exit: 0,
    stdout: "recorded 2 cases to t.jsonl\n",
    stderr: "",
  });
  assert.deepEqual(bloodify(["replay", "t.jsonl", "--", "echo", "hi"]), {
    exit: 0,
    stdout: "ok   c1\nok   c2\n2 cases, 0 failed\n",
    stderr: "",
  });
  const bad = bloodify(["replay", "t.jsonl", "--json", "--", "echo", "ho"]);
  assert.equal(bad.exit, 1);
  assert.deepEqual(JSON.parse(bad.stdout), {
    pass: false,
    total: 2,
    failed: 2,
    cases: [
      { id: "c1", pass: false, diffs: [{ field: "stdout", expected: "hi a\n", actual: "ho a\n" }] },
      { id: "c2", pass: false, diffs: [{ field: "stdout", expected: "hi b\n", actual: "ho b\n" }] },
    ],
  });
});

test("a failed replay ends with a hint about changed files, but not with --json", () => {
  writeFileSync(join(cwd, "read.txt"), "old\n");
  writeFileSync(join(cwd, "reads.jsonl"), '{"args":["read.txt"]}\n');
  assert.equal(bloodify(["record", "--inputs", "reads.jsonl", "--out", "reads.trace", "--", "cat"]).exit, 0);
  assert.match(readFileSync(join(cwd, "reads.trace"), "utf8"), /"args":\["read.txt"\],"stdin":"","out"/);
  assert.doesNotMatch(bloodify(["replay", "reads.trace", "--", "cat"]).stdout, /hint/);
  writeFileSync(join(cwd, "read.txt"), "new\n");
  const r = bloodify(["replay", "reads.trace", "--", "cat"]);
  assert.equal(r.exit, 1);
  assert.match(r.stdout, /\n1 cases, 1 failed\nhint: files that the program reads may have changed since record\. If so, record again\n$/);
  assert.doesNotMatch(bloodify(["replay", "reads.trace", "--json", "--", "cat"]).stdout, /hint/);
});

test("replay --ignore stderr", () => {
  assert.equal(recordTo("err.jsonl", "--", "sh", "-c", "echo one >&2").exit, 0);
  const port = ["--", "sh", "-c", "echo two >&2"];
  assert.equal(bloodify(["replay", "err.jsonl", ...port]).exit, 1);
  assert.equal(bloodify(["replay", "err.jsonl", "--ignore", "stderr", ...port]).exit, 0);
});

test("record saves only the env vars that --env names", () => {
  const args = ["record", "--inputs", "in.jsonl", "--out", "env.jsonl", "--env", "BT_A", "--env", "BT_B", "--timeout", "5000"];
  assert.equal(bloodify([...args, "--", "echo"], { BT_A: "1", BT_B: "", BT_SECRET: "s3cret" }).exit, 0);
  const text = readFileSync(join(cwd, "env.jsonl"), "utf8");
  assert.deepEqual(JSON.parse(text.split("\n")[0]!), {
    type: "header",
    v: 1,
    kind: "cli",
    cmd: ["echo"],
    env: { BT_A: "1", BT_B: "" },
    timeout_ms: 5000,
  });
  assert.doesNotMatch(text, /s3cret/);
});

test("record writes nothing when a case is unstable", () => {
  const r = recordTo("unstable.jsonl", "--", "sh", "-c", "echo $$");
  assert.equal(r.exit, 1);
  assert.match(r.stderr, /^c1: unstable stdout\nc2: unstable stdout\n2 cases rejected/);
  assert.equal(existsSync(join(cwd, "unstable.jsonl")), false);
});

test("usage and toolchain errors exit 2 with a message and no stack", () => {
  recordTo("ok.jsonl", "--", "echo");
  for (const [args, message] of [
    [[], /^bloodify: usage:/],
    [["nope"], /unknown command "nope"/],
    [["doctor", "--fast"], /--fast/],
    [["record", "--inputs", "in.jsonl", "--out", "x"], /missing -- <cmd>/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--"], /missing -- <cmd>/],
    [["record", "--inputs", "in.jsonl", "--", "echo"], /needs --inputs and --out/],
    [["record", "--inputs", "none.jsonl", "--out", "x", "--", "echo"], /ENOENT/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--timeout", "0", "--", "echo"], /--timeout/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--env", "BT_UNSET", "--", "echo"], /BT_UNSET: not set/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--", "bloodify-no-such-command"], /cannot run/],
    [["replay", "--", "echo"], /exactly one trace file/],
    [["replay", "in.jsonl", "--", "echo"], /in.jsonl:1: expected a v1 cli trace header/],
    [["replay", "ok.jsonl", "--ignore", "stdout", "--", "echo"], /--ignore only takes stderr/],
    [["replay", "ok.jsonl", "--", "bloodify-no-such-command"], /cannot run/],
  ] as [string[], RegExp][]) {
    const r = bloodify(args);
    assert.equal(r.exit, 2, args.join(" "));
    assert.match(r.stderr, message);
    assert.doesNotMatch(r.stderr, /\n {4}at /);
  }
  assert.equal(existsSync(join(cwd, "x")), false);
});

test("doctor exits 2 without a toolchain, and --help exits 0", () => {
  const r = bloodify(["doctor"], { PATH: cwd });
  assert.deepEqual(r, { exit: 2, stdout: "FAIL blood runs: cannot run blood: ENOENT\n", stderr: "" });
  assert.equal(bloodify(["--help"]).exit, 0);
});
