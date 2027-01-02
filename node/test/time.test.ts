import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { formatComparison, formatWorth, measure } from "../src/time.ts";
import type { Times } from "../src/time.ts";

// blood/time_tests.blood has the same numbers and the same reports. Change both together.
/** Ten runs: `rest`, then as many of `usual` as it takes. */
const times = (id: string, usual: number, ...rest: number[]): Times => ({
  id,
  runs: [...rest, ...Array<number>(10 - rest.length).fill(usual)],
});

test("compares the cases that take twice the startup, without the best and the worst run", () => {
  const original = [
    times("tiny", 30.04),
    times("short", 59),
    times("faster", 130.04, 30, 90.04, 110.04, 900),
    times("much faster", 130.04),
    times("slower", 40.04),
    times("same", 130.04),
    times("unclear", 130.04, 90.04, 90.04),
    times("port at startup", 130.04),
    times("original at startup", 30.04),
  ];
  const port = [
    times("tiny", 3),
    times("short", 5.9),
    times("faster", 13),
    times("much faster", 13, 2, 2),
    times("slower", 103),
    times("same", 103),
    times("unclear", 83),
    times("port at startup", 3),
    times("original at startup", 103),
  ];
  assert.equal(
    formatComparison(original, port),
    `time, without startup (original 30.0 ms, port 3.0 ms):
  faster: original 100.0 ms, port 10.0 ms: port 6.0 to 10.0 times faster
  much faster: original 100.0 ms, port 10.0 ms: port more than 10.0 times faster
  slower: original 10.0 ms, port 100.0 ms: port 10.0 to 10.0 times slower
  same: original 100.0 ms, port 100.0 ms: no clear difference
  unclear: original 100.0 ms, port 80.0 ms: no clear difference
  port at startup: original 100.0 ms, port 0.0 ms: port faster, but too close to its startup to say how much
  original at startup: original 0.0 ms, port 100.0 ms: port slower, but the original is too close to its startup to say how much
  2 cases are mostly startup, not compared
note: times change with the machine and the input. Run it again later, and trust only what stays the same`,
  );
  assert.equal(
    formatComparison(original.slice(0, 2), port.slice(0, 2)),
    `time: not compared, every case is mostly startup (original 30.0 ms, port 3.0 ms)
hint: record one very small input and one that takes much longer`,
  );
});

test("worth-it says how much is startup, or that it cannot tell", () => {
  const cases = [times("other", 59), times("small", 30), times("large", 400)];
  assert.equal(
    formatWorth(cases),
    `3 cases, the original ran 10 times on each
startup takes at most 30.0 ms, the time of the fastest case (small)
  large: 400.0 ms, at most 8% is startup
  2 cases are mostly startup
note: the rest is the program's own work. This cannot predict whether a port would do it faster`,
  );
  assert.equal(
    formatWorth(cases.slice(0, 2)),
    `2 cases, the original ran 10 times on each
cannot tell how much is startup: no case takes twice as long as the fastest one (small, 30.0 ms)
Either all of them are mostly startup, or even the fastest one does a lot of work
hint: record one very small input and one that takes much longer`,
  );
});

test("the time to copy the fixture does not count", () => {
  const fixture = mkdtempSync(join(tmpdir(), "bloodify-test-"));
  try {
    for (let i = 0; i < 500; i++) writeFileSync(join(fixture, String(i)), "x");
    const start = performance.now();
    const [[c1] = []] = measure({
      header: { type: "header", v: 1, kind: "cli", cmd: ["true"], env: {}, timeout_ms: 10_000, fixture },
      cases: [{ type: "case", id: "c1", args: [], stdin: "", out: { exit: 0, stdout: "", stderr: "", files: [] } }],
    }, undefined, false);
    const all = performance.now() - start;
    const counted = c1!.runs.reduce((a, b) => a + b);
    assert.ok(counted * 2 < all, `${counted} of ${all} ms`);
  } finally {
    rmSync(fixture, { recursive: true });
  }
});
