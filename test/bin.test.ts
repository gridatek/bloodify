import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

// Without this, a test that ignores BLOODIFY_BIN would check the Node version and still pass.
for (const file of ["cli.test.ts", "gate.test.ts", "slug.test.ts"]) {
  test(`${file} runs the program named by BLOODIFY_BIN`, () => {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", join(import.meta.dirname, file)], {
      encoding: "utf8",
      env: { ...env, BLOODIFY_BIN: "/bin/false" },
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /^# pass 0$/m);
  });
}
