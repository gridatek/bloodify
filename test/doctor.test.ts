import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { doctor, formatChecks } from "../src/doctor.ts";
import type { Check } from "../src/doctor.ts";

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;

function fakeBlood(t: TestContext, script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "bloodify-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "blood");
  writeFileSync(path, `#!/bin/sh\n${script}`);
  chmodSync(path, 0o755);
  return path;
}

/** Answers like Blood for the packages that doctor writes. `build` runs first and may exit early. */
const answers = (build: string) => `
case "$1" in --version) echo fake; exit 0 ;; esac
here=$(basename "$PWD")
case "$here" in good | swapped | calls-main | no-fake | export | export-fails | limited | host* | libc*) ;; *) exit 2 ;; esac
case "$1 $here" in
  "check good" | "check export" | "check host" | "check host-caps" | "check libc") exit 0 ;;
  check*) exit 1 ;;
  pkg*) [ "$2" = graph ] && echo '{"root":"/","members":[{"name":"c","dir":"c"},{"name":"probe","dir":"."}]}' && exit 0
    echo '{"caps":["Stdio"],"allow_ffi":true,"ffi_deps":["c"]}'; exit 0 ;;
  "test swapped") exit 2 ;;
  test*) [ "$2" = -k ] && exit 2; echo '{"ok":true,"passed":1,"exit_code":0}'; exit 0 ;;
esac
${build}
code=101
[ "$2" = probe.failure.main ] && code=1
printf '#!/bin/sh\\nexit %s\\n' "$code" > "$4"
chmod +x "$4"
`;

const notOk = (checks: Check[]) => checks.filter((c) => c.status !== "ok");

test("a missing toolchain is one failed check", () => {
  assert.deepEqual(doctor("bloodify-no-such-blood"), [
    { name: "blood runs", status: "fail", detail: "cannot run bloodify-no-such-blood: ENOENT" },
  ]);
});

test("a failed build is reported with its output and skips only its own run", (t) => {
  const checks = doctor(fakeBlood(t, answers('echo "error: clang not found" >&2; exit 1')));
  const detail = "expected exit 0, got 1\nerror: clang not found";
  assert.deepEqual(notOk(checks), [
    { name: "trap program builds", status: "fail", detail },
    { name: "a trap exits 101", status: "skip", detail: 'needs "trap program builds"' },
    { name: "failure program builds", status: "fail", detail },
    { name: "an uncaught failure exits 1", status: "skip", detail: 'needs "failure program builds"' },
  ]);
  assert.equal(checks.length, 26);
});

test("a probe that times out is reported with its output and skips only its own run", (t) => {
  const hang = 'if [ "$2" = probe.trap.main ]; then echo linking; exec sleep 30; fi';
  const checks = doctor(fakeBlood(t, answers(hang)), 2000);
  assert.deepEqual(notOk(checks), [
    { name: "trap program builds", status: "fail", detail: "timed out after 2000 ms\nlinking" },
    { name: "a trap exits 101", status: "skip", detail: 'needs "trap program builds"' },
  ]);
  assert.equal(checks.length, 26);
});

test("a build that succeeds but writes no program fails the run, not the report", (t) => {
  const failed = notOk(doctor(fakeBlood(t, answers('[ "$2" = probe.trap.main ] && exit 0'))));
  assert.deepEqual(failed.map((c) => c.name), ["a trap exits 101"]);
  assert.match(failed[0]!.detail, /^cannot run .*trap: ENOENT$/);
});

test("a toolchain that behaves differently fails the checks it breaks", (t) => {
  // Builds programs that exit 0, and exits 0 for everything else.
  const script = 'echo fake\nif [ "$3" = -o ]; then printf "#!/bin/sh\\n" > "$4"; chmod +x "$4"; fi\n';
  const checks = notOk(doctor(fakeBlood(t, script)));
  assert.deepEqual(checks.map((c) => [c.status, c.name]), [
    ["fail", "check outside a package exits 2"],
    ["fail", "test outside a package exits 2"],
    ["fail", "build outside a package exits 2"],
    ["fail", "`fails` then `needs` is rejected"],
    ["fail", "a test without a fake for a service is rejected"],
    ["fail", "a helper that calls `main` is rejected"],
    ["fail", "test exits 2 when nothing matches"],
    ["skip", "test exits 2 when the code does not compile"],
    ["fail", "test --json prints a report"],
    ["fail", "pkg graph --json reports root and members"],
    ["fail", "pkg info --json reports caps, ffi and ffi_deps"],
    ["fail", "a trap exits 101"],
    ["fail", "an uncaught failure exits 1"],
    ["fail", "an export with `fails` is rejected"],
    ["fail", "`caps` without .Fs refuses Host's files"],
    ["fail", "`caps` without .Process refuses Host's programs"],
    ["fail", "Libc without `ffi` is rejected"],
  ]);
  assert.equal(checks[0]!.detail, "expected exit 2, got 0\nfake");
});

test("a toolchain that refuses Host and Libc skips the checks that depend on them", (t) => {
  const refuse = 'case "$1 $(basename "$PWD")" in "check host"* | "check libc"*) exit 1 ;; esac\n';
  const checks = notOk(doctor(fakeBlood(t, refuse + answers(""))));
  assert.deepEqual(checks.map((c) => [c.status, c.name]), [
    ["fail", "`main` can provide Host without `needs`"],
    ["skip", "`caps` with .Fs and .Process allows Host"],
    ["skip", "`caps` without .Fs refuses Host's files"],
    ["skip", "`caps` without .Process refuses Host's programs"],
    ["fail", "Libc with `ffi` compiles"],
    ["skip", "Libc without `ffi` is rejected"],
  ]);
});

test("a report without the expected fields is not called invalid JSON", (t) => {
  for (const [report, detail] of [["{}", "unexpected report\n{}"], ["null", "unexpected report\nnull"], ["{", "not JSON\n{"]]) {
    const script = `case "$*" in *--json) echo '${report}'; exit 0 ;; esac\n${answers("")}`;
    const failed = notOk(doctor(fakeBlood(t, script)));
    assert.deepEqual(failed.map((c) => [c.name, c.detail]), [
      ["test --json prints a report", detail],
      ["pkg graph --json reports root and members", detail],
      ["pkg info --json reports caps, ffi and ffi_deps", detail],
    ]);
  }
});

test("the installed toolchain passes", { skip: noBlood }, () => {
  const checks = doctor();
  assert.deepEqual(notOk(checks), [], formatChecks(checks));
});

test("the report has one line per check and indents details", () => {
  assert.equal(
    formatChecks([
      { name: "a", status: "ok", detail: "" },
      { name: "b", status: "fail", detail: "expected exit 2, got 0\noutput" },
      { name: "c", status: "skip", detail: 'needs "b"' },
    ]),
    'ok   a\nFAIL b: expected exit 2, got 0\n     output\nskip c: needs "b"',
  );
});
