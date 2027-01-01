import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./run.ts";
import { decode, UsageError } from "./trace.ts";
import type { Output } from "./trace.ts";

export type Check = { name: string; ok: boolean; detail: string };

const SIGNATURE = "needs { Source } fails { Empty }";
const SWAPPED = "fails { Empty } needs { Source }";

const PROBE = `namespace probe

@derive(Copy, Show) pub struct Empty { code: u64 }

pub service Source { fn get() -> u64 }

layer Source.Fake: Source { fn get() -> u64 { 41 } }

pub fn next(step: u64) -> u64 ${SIGNATURE} {
    if step == 0 { fail Empty { code: 1 } }
    Source.get() + step
}

test "uses the fake" {
    provide { Source.Fake } { assert next(1)? == 42 }
}

namespace probe.trap

pub fn main() {
    let xs: Vec<u64> = []
    let n = xs.len()
    let _ = xs[n]
}

namespace probe.failure

pub fn main() fails { probe.Empty } { fail probe.Empty { code: 1 } }
`;

const EXPORT = `namespace probe

@derive(Copy, Show) pub struct Empty { code: u64 }

@export("probe_id") pub fn id(x: i32) -> i32 { x }
`;

/** Check each Blood fact that CLAUDE.md lists against the toolchain on PATH. */
export function doctor(blood = "blood"): Check[] {
  const root = mkdtempSync(join(tmpdir(), "bloodify-doctor-"));
  try {
    return probe(blood, root);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return [{ name: "blood runs", ok: false, detail: err.message }];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function probe(blood: string, root: string): Check[] {
  const exec = (cwd: string, cmd: string[]): Output => {
    const result = run(cmd, { args: [], stdin: "" }, {
      cwd,
      timeout_ms: 60_000,
      // Keeps Blood's cache entries for these throwaway packages out of the user's cache.
      env: { XDG_CACHE_HOME: join(root, "cache") },
    });
    if ("fault" in result) throw new UsageError(`${cmd.join(" ")}: ${result.fault}`);
    return result;
  };
  const pkg = (dir: string, source: string, fields = ""): string => {
    const path = join(root, dir);
    mkdirSync(path);
    writeFileSync(join(path, "package.blood"), `Package { name: "probe"${fields} }\n`);
    writeFileSync(join(path, "main.blood"), source);
    return path;
  };
  const exits = (name: string, cwd: string, cmd: string[], want: number): Check => {
    const got = exec(cwd, cmd);
    const ok = got.exit === want;
    return { name, ok, detail: ok ? "" : `expected exit ${want}, got ${got.exit}\n${text(got)}` };
  };

  const version = exec(root, [blood, "--version"]);
  const good = pkg("good", PROBE);
  const swapped = pkg("swapped", PROBE.replace(SIGNATURE, SWAPPED));
  const ffi = ", ffi: Ffi { symbols: [] }";
  const exported = pkg("export", EXPORT, ffi);
  const failing = pkg("export-fails", EXPORT.replace("-> i32 {", "-> i32 fails { Empty } {"), ffi);

  return [
    { name: text(version), ok: version.exit === 0, detail: "" },
    exits("check outside a package exits 2", root, [blood, "check"], 2),
    exits("test outside a package exits 2", root, [blood, "test"], 2),
    exits("build outside a package exits 2", root, [blood, "build"], 2),
    exits("`needs` then `fails` compiles", good, [blood, "check"], 0),
    exits("`fails` then `needs` is rejected", swapped, [blood, "check"], 1),
    exits("a test can `provide` a fake", good, [blood, "test"], 0),
    exits("test exits 2 when nothing matches", good, [blood, "test", "-k", "no such test"], 2),
    exits("test exits 2 when the code does not compile", swapped, [blood, "test"], 2),
    jsonReport(exec(good, [blood, "test", "--json"])),
    exits("trap program builds", good, [blood, "build", "probe.trap.main", "-o", "trap"], 0),
    exits("a trap exits 101", good, [join(good, "trap")], 101),
    exits("failure program builds", good, [blood, "build", "probe.failure.main", "-o", "failure"], 0),
    exits("an uncaught failure exits 1", good, [join(good, "failure")], 1),
    exits("an export without `fails` compiles", exported, [blood, "check"], 0),
    exits("an export with `fails` is rejected", failing, [blood, "check"], 1),
  ];
}

function jsonReport(got: Output): Check {
  const name = "test --json prints a report";
  try {
    const report = JSON.parse(decode(got.stdout).toString());
    const ok = report.ok === true && report.passed === 1 && report.exit_code === 0;
    return { name, ok, detail: ok ? "" : `unexpected report\n${text(got)}` };
  } catch {
    return { name, ok: false, detail: `not JSON\n${text(got)}` };
  }
}

const text = (o: Output): string => Buffer.concat([decode(o.stdout), decode(o.stderr)]).toString().trim();

export function formatChecks(checks: Check[]): string {
  return checks
    .map(({ name, ok, detail }) => `${ok ? "ok  " : "FAIL"} ${name}${detail && `: ${detail.replaceAll("\n", "\n     ")}`}`)
    .join("\n");
}
