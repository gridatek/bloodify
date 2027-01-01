import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { doctor, formatChecks } from "../src/doctor.ts";

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;

test("a missing toolchain is one failed check", () => {
  assert.deepEqual(doctor("bloodify-no-such-blood"), [
    { name: "blood runs", ok: false, detail: "cannot run bloodify-no-such-blood: ENOENT" },
  ]);
});

test("a toolchain that behaves differently fails the checks it breaks", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bloodify-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const blood = join(dir, "blood");
  // Builds programs that exit 0, and exits 0 for everything else.
  writeFileSync(blood, '#!/bin/sh\necho fake\nif [ "$3" = -o ]; then printf "#!/bin/sh\\n" > "$4"; chmod +x "$4"; fi\n');
  chmodSync(blood, 0o755);

  const failed = doctor(blood).filter((c) => !c.ok);
  assert.deepEqual(failed.map((c) => c.name), [
    "check outside a package exits 2",
    "test outside a package exits 2",
    "build outside a package exits 2",
    "`fails` then `needs` is rejected",
    "test exits 2 when nothing matches",
    "test exits 2 when the code does not compile",
    "test --json prints a report",
    "a trap exits 101",
    "an uncaught failure exits 1",
    "an export with `fails` is rejected",
  ]);
  assert.equal(failed[0]?.detail, "expected exit 2, got 0\nfake");
});

test("the installed toolchain passes", { skip: noBlood }, () => {
  const checks = doctor();
  assert.deepEqual(checks.filter((c) => !c.ok), [], formatChecks(checks));
});

test("the report has one line per check and indents details", () => {
  assert.equal(
    formatChecks([
      { name: "a", ok: true, detail: "" },
      { name: "b", ok: false, detail: "expected exit 2, got 0\noutput" },
    ]),
    "ok   a\nFAIL b: expected exit 2, got 0\n     output",
  );
});
