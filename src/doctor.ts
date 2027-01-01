import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./run.ts";
import type { Fault } from "./run.ts";
import { decode, UsageError } from "./trace.ts";
import type { Output } from "./trace.ts";

export type Check = { name: string; status: "ok" | "fail" | "skip"; detail: string };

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

const CALLS_MAIN = `
namespace probe.helper

fn helper() { probe.trap.main() }
`;

const NO_FAKE = `
namespace probe.nofake

test "no fake" { let _ = std.sys.Fs.exists("/")? }
`;

const HOST = `namespace probe

pub fn main() fails { std.sys.IoError, std.sys.Nonzero, std.Malformed } {
    provide { std.sys.Host } {
        let _ = std.sys.Fs.read_text("package.blood")?
        let _ = std.sys.Process.run(std.sys.command("true"))?
    }
}
`;

const LIBC = `namespace probe

pub fn main() fails { std.os.Errno } {
    provide { std.os.Libc } { let _ = std.os.Libc.open("package.blood", 0, 0u32)? }
}
`;

/** Check each Blood fact that CLAUDE.md lists against the toolchain on PATH. */
export function doctor(blood = "blood", timeout_ms = 60_000): Check[] {
  const root = mkdtempSync(join(tmpdir(), "bloodify-doctor-"));
  try {
    return probe(blood, timeout_ms, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function probe(blood: string, timeout_ms: number, root: string): Check[] {
  const exec = (cwd: string, cmd: string[]): Output | Fault => {
    // Keeps Blood's cache entries for these throwaway packages out of the user's cache.
    const env = { XDG_CACHE_HOME: join(root, "cache") };
    try {
      return run(cmd, { args: [], stdin: "" }, { cwd, timeout_ms, env });
    } catch (err) {
      if (!(err instanceof UsageError)) throw err;
      return { fault: err.message, stdout: "", stderr: "" };
    }
  };
  const pkg = (dir: string, source: string, fields = ""): string => {
    const path = join(root, dir);
    mkdirSync(path);
    writeFileSync(join(path, "package.blood"), `Package { name: "probe"${fields} }\n`);
    writeFileSync(join(path, "main.blood"), source);
    return path;
  };

  const version = exec(root, [blood, "--version"]);
  const broken = problem(version, 0);
  if (broken) return [{ name: "blood runs", status: "fail", detail: broken }];
  const checks: Check[] = [{ name: text(version), status: "ok", detail: "" }];

  /** `needs` is the check without which this one would prove nothing. */
  const exits = (name: string, cwd: string, cmd: string[], want: number, needs?: Check): Check => {
    const check: Check = { name, status: "ok", detail: "" };
    checks.push(check);
    if (needs && needs.status !== "ok") {
      return Object.assign(check, { status: "skip", detail: `needs "${needs.name}"` });
    }
    const detail = problem(exec(cwd, cmd), want);
    return Object.assign(check, { status: detail ? "fail" : "ok", detail });
  };

  const good = pkg("good", PROBE);
  const swapped = pkg("swapped", PROBE.replace(SIGNATURE, SWAPPED));
  const callsMain = pkg("calls-main", PROBE + CALLS_MAIN);
  const noFake = pkg("no-fake", PROBE + NO_FAKE);
  const ffi = ", ffi: Ffi { symbols: [] }";
  const exported = pkg("export", EXPORT, ffi);
  const failing = pkg("export-fails", EXPORT.replace("-> i32 {", "-> i32 fails { Empty } {"), ffi);

  exits("check outside a package exits 2", root, [blood, "check"], 2);
  exits("test outside a package exits 2", root, [blood, "test"], 2);
  exits("build outside a package exits 2", root, [blood, "build"], 2);

  const compiles = exits("`needs` then `fails` compiles", good, [blood, "check"], 0);
  const rejected = exits("`fails` then `needs` is rejected", swapped, [blood, "check"], 1, compiles);
  exits("a test can `provide` a fake", good, [blood, "test"], 0);
  exits("a test without a fake for a service is rejected", noFake, [blood, "check"], 1, compiles);
  exits("a helper that calls `main` is rejected", callsMain, [blood, "check"], 1, compiles);
  exits("test exits 2 when nothing matches", good, [blood, "test", "-k", "no such test"], 2, compiles);
  exits("test exits 2 when the code does not compile", swapped, [blood, "test"], 2, rejected);
  const report = (name: string, cwd: string, args: string[], expected: (report: any) => boolean): void => {
    checks.push(jsonReport(name, exec(cwd, [blood, ...args, "--json"]), expected));
  };
  report("test --json prints a report", good, ["test"], (r) => r.ok === true && r.passed === 1 && r.exit_code === 0);
  const limited = pkg("limited", PROBE, `, caps: [.Stdio]${ffi}, deps: [Dep { name: "c", allow_ffi: true }]`);
  writeFileSync(join(limited, "workspace.blood"), 'Workspace { members: [".", "c"] }\n');
  mkdirSync(join(limited, "c"));
  writeFileSync(join(limited, "c", "package.blood"), `Package { name: "c"${ffi} }\n`);
  report("pkg graph --json reports root and members", limited, ["pkg", "graph"], ({ root, members }) =>
    typeof root === "string" && members.length === 2 &&
    members.some((m: any) => m.name === "probe" && m.dir === ".") && members.some((m: any) => m.name === "c" && m.dir === "c"));
  report("pkg info --json reports caps, ffi and ffi_deps", limited, ["pkg", "info", "probe"], (r) =>
    r.caps.join() === "Stdio" && r.allow_ffi === true && r.ffi_deps.join() === "c");

  const trap = exits("trap program builds", good, [blood, "build", "probe.trap.main", "-o", "trap"], 0);
  exits("a trap exits 101", good, [join(good, "trap")], 101, trap);
  const failure = exits("failure program builds", good, [blood, "build", "probe.failure.main", "-o", "failure"], 0);
  exits("an uncaught failure exits 1", good, [join(good, "failure")], 1, failure);

  const exports = exits("an export without `fails` compiles", exported, [blood, "check"], 0);
  exits("an export with `fails` is rejected", failing, [blood, "check"], 1, exports);

  // These only check, so the programs never run.
  const check = [blood, "check"];
  const host = exits("`main` can provide Host without `needs`", pkg("host", HOST), check, 0);
  const capped = pkg("host-caps", HOST, ", caps: [.Fs, .Process]");
  const granted = exits("`caps` with .Fs and .Process allows Host", capped, check, 0, host);
  const noFs = pkg("host-no-fs", HOST, ", caps: [.Process]");
  exits("`caps` without .Fs refuses Host's files", noFs, check, 1, granted);
  const noProcess = pkg("host-no-process", HOST, ", caps: [.Fs]");
  exits("`caps` without .Process refuses Host's programs", noProcess, check, 1, granted);

  const libc = exits("Libc with `ffi` compiles", pkg("libc", LIBC, ", caps: [], ffi: Ffi {}"), check, 0);
  exits("Libc without `ffi` is rejected", pkg("libc-no-ffi", LIBC, ", caps: []"), check, 1, libc);
  return checks;
}

/** What went wrong, with the program's output, or "" when it exited with `want`. */
export function problem(got: Output | Fault, want: number): string {
  if ("exit" in got && got.exit === want) return "";
  const what = "fault" in got ? got.fault : `expected exit ${want}, got ${got.exit}`;
  return `${what}\n${text(got)}`.trim();
}

/** Blood documents none of these reports, so check the fields that bloodify reads. */
function jsonReport(name: string, got: Output | Fault, expected: (report: any) => boolean): Check {
  const detail = problem(got, 0);
  if (detail) return { name, status: "fail", detail };
  let report: unknown;
  try {
    report = JSON.parse(decode(got.stdout).toString());
  } catch {
    return { name, status: "fail", detail: `not JSON\n${text(got)}` };
  }
  let matches = false;
  try {
    matches = expected(report);
  } catch {
    // A field that `expected` reads is missing.
  }
  return matches ? { name, status: "ok", detail: "" } : { name, status: "fail", detail: `unexpected report\n${text(got)}` };
}

const text = (o: Output | Fault): string =>
  Buffer.concat([decode(o.stdout), decode(o.stderr)]).toString().trim();

const LABEL = { ok: "ok  ", fail: "FAIL", skip: "skip" };

export function formatChecks(checks: Check[]): string {
  return checks
    .map(({ name, status, detail }) => `${LABEL[status]} ${name}${detail && `: ${detail.replaceAll("\n", "\n     ")}`}`)
    .join("\n");
}
