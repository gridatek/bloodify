import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));

/** A copy of templates/port, as a user would make. */
function copy(): string {
  const dir = mkdtempSync(join(tmp, "port-"));
  cpSync(join(import.meta.dirname, "../templates/port"), dir, { recursive: true });
  return dir;
}

function blood(cwd: string, ...args: string[]) {
  const env = { ...process.env, XDG_CACHE_HOME: join(tmp, "cache"), BLOOD_NO_VERDICT_CACHE: "1" };
  const { status, stdout, stderr } = spawnSync("blood", args, { cwd, env, encoding: "utf8" });
  return { status, output: stdout + stderr };
}

function rewrite(file: string, from: string, to: string): void {
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(from), `${file} has no ${from}`);
  writeFileSync(file, text.replace(from, () => to));
}

test("a copy of the template passes its own tests, with none skipped", { skip: noBlood }, () => {
  const r = blood(copy(), "test");
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /executed=4 passed=4 failed=0 skipped=0/);
});

test("the template's tests catch a wrong file, which gate does not check", { skip: noBlood }, () => {
  const dir = copy();
  rewrite(join(dir, "main.blood"), "$old$seconds", "$seconds");
  const r = blood(dir, "test");
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /passed=3 failed=1/);
});

test("without the file fake the tests do not compile, so they cannot reach the disk", { skip: noBlood }, () => {
  const dir = copy();
  rewrite(join(dir, "main_tests.blood"), " std.sys.MemFs,", "");
  const r = blood(dir, "test");
  assert.equal(r.status, 2, r.output);
  assert.match(r.output, /needs `std\.sys\.Fs`/);
  assert.match(r.output, /executed=0/);
});

test("the same program built for real uses the real disk and fails as the tests expect", { skip: noBlood }, () => {
  const dir = copy();
  const program = join(dir, "program");
  const built = blood(dir, "build", "-o", program);
  assert.equal(built.status, 0, built.output);
  const log = join(dir, "log");
  assert.ok(!existsSync(log));
  const r = spawnSync(program, [log], { input: "hi", encoding: "utf8" });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, `saved ${log}\n`, ""]);
  assert.match(readFileSync(log, "utf8"), /^\d+ hi\n$/);

  // The template's tests expect the same outcomes from `run_case`.
  writeFileSync(log, Buffer.from([255]));
  for (const [path, error] of [[log, "std.Malformed"], [join(dir, "missing/log"), "std.sys.IoError"]] as const) {
    const failed = spawnSync(program, [path], { input: "hi", encoding: "utf8" });
    assert.deepEqual([failed.status, failed.stdout, failed.stderr], [1, "", `blood failure: ${error}\n`]);
  }
});
