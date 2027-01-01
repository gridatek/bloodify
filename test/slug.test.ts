import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

// The program under test: BLOODIFY_BIN when it is set, the Node version otherwise.
const [BIN, ...ENTRY]: [string, ...string[]] = process.env.BLOODIFY_BIN
  ? [resolve(process.env.BLOODIFY_BIN)]
  : [process.execPath, join(import.meta.dirname, "../src/cli.ts")];
const example = join(import.meta.dirname, "../examples/slug");
const port = join(example, "port");
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;

function ok(cwd: string, cmd: string, ...args: string[]) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
}
const bloodify = (...args: string[]) =>
  spawnSync(BIN, [...ENTRY, ...args], { cwd: example, encoding: "utf8" });

before(() => {
  for (const name of ["in", "held"]) {
    ok(example, BIN, ...ENTRY, "record", "--inputs", `${name}.jsonl`, "--out", join(tmp, name), "--", "node", "slug.mjs");
  }
});

test("the Blood port matches slug.mjs on both input files", { skip: noBlood }, () => {
  ok(port, "blood", "check");
  ok(port, "blood", "test");
  ok(port, "blood", "build", "-o", join(tmp, "slug"));
  for (const name of ["in", "held"]) ok(example, BIN, ...ENTRY, "replay", join(tmp, name), "--", join(tmp, "slug"));
});

test("a wrong port is caught", () => {
  const r = bloodify("replay", join(tmp, "in"), "--", "tr", "A-Z", "a-z");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FAIL c1\n/);
});
