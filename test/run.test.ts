import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { test } from "node:test";
import { run } from "../src/run.ts";
import { UsageError } from "../src/trace.ts";

const node = (code: string) => [process.execPath, "-e", code];
const empty = { args: [], stdin: "" };
const timeout_ms = 10_000;

test("captures exit code, stdout and stderr, and passes args and stdin", () => {
  const code = `
    process.stdout.write(process.argv.slice(1).join() + require("fs").readFileSync(0));
    process.stderr.write("warn");
    process.exitCode = 3;`;
  assert.deepEqual(run(node(code), { args: ["a", "b c"], stdin: "in" }, { timeout_ms }), {
    exit: 3,
    stdout: "a,b cin",
    stderr: "warn",
  });
});

test("bytes that are not UTF-8 go in and come out unchanged", () => {
  const stdin = { b64: "/wD+" };
  assert.deepEqual(run(["cat"], { args: [], stdin }, { timeout_ms }), { exit: 0, stdout: stdin, stderr: "" });
});

test("a program may ignore its stdin", () => {
  const stdin = "x".repeat(5_000_000);
  assert.deepEqual(run(["true"], { args: [], stdin }, { timeout_ms }), { exit: 0, stdout: "", stderr: "" });
});

test("env is laid over the current environment", () => {
  process.env.BLOODIFY_TEST_KEEP = "kept";
  const code = "console.log(process.env.BLOODIFY_TEST_KEEP, process.env.BLOODIFY_TEST_SET)";
  const out = run(node(code), empty, { timeout_ms, env: { BLOODIFY_TEST_SET: "set" } });
  assert.deepEqual(out, { exit: 0, stdout: "kept set\n", stderr: "" });
});

test("cwd sets the working directory", () => {
  const cwd = realpathSync(tmpdir());
  assert.deepEqual(run(["pwd"], empty, { timeout_ms, cwd }), { exit: 0, stdout: `${cwd}\n`, stderr: "" });
});

test("timeouts and signals are faults, not outputs", () => {
  assert.deepEqual(run(["sleep", "30"], empty, { timeout_ms: 100 }), {
    fault: "timed out after 100 ms",
    stdout: "",
    stderr: "",
  });
  // The shell exits at once, but its child still holds stdout open.
  assert.deepEqual(run(["sh", "-c", "sleep 3 & echo hi"], empty, { timeout_ms: 1000 }), {
    fault: "timed out after 1000 ms",
    stdout: "hi\n",
    stderr: "",
  });
  assert.deepEqual(run(["sh", "-c", "echo bye >&2; kill -TERM $$"], empty, { timeout_ms }), {
    fault: "killed by SIGTERM",
    stdout: "",
    stderr: "bye\n",
  });
});

test("a command that cannot start is a usage error", () => {
  assert.throws(() => run(["bloodify-no-such-command"], empty, { timeout_ms }), (err) => {
    return err instanceof UsageError && /cannot run bloodify-no-such-command: ENOENT/.test(err.message);
  });
});
