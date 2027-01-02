import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { doctor, formatChecks, problem } from "./doctor.ts";
import { excess } from "./permissions.ts";
import { record } from "./record.ts";
import { formatResults, replay } from "./replay.ts";
import type { CaseResult } from "./replay.ts";
import { run } from "./run.ts";
import { decode, parseInputs, UsageError } from "./trace.ts";
import type { Input, Trace } from "./trace.ts";

export type GateOptions = {
  trace: Trace;
  /** Folder of the Blood package. */
  port: string;
  /** Input file that the porting agent must not have seen. Without it, the held-out step is left out. */
  heldOut: string | undefined;
  ignoreStderr: boolean;
  /** Names from ALLOWABLE that the port may use. */
  allow: string[];
  print: (text: string) => void;
};

/** Judge a port step by step. Returns false when the port fails, and throws UsageError when it cannot be judged. */
export function gate({ trace, port, heldOut, ignoreStderr, allow, print }: GateOptions): boolean {
  if (!existsSync(join(port, "package.blood"))) throw new UsageError(`--port ${port}: no package.blood there`);
  const inputs = heldOut === undefined ? undefined : readHeldOut(heldOut, port, trace);

  const step = (name: string, detail: string): boolean => {
    print(formatChecks([{ name, status: detail ? "fail" : "ok", detail }]));
    return !detail;
  };
  const warn = (cases: Trace["cases"]): void => {
    const ids = cases.filter((c) => c.out.exit === 1).map((c) => c.id);
    if (!ignoreStderr || ids.length === 0) return;
    print(`warn the original exits 1 in ${ids.join(", ")}: with --ignore stderr, a port that crashes there can pass`);
  };

  const tmp = mkdtempSync(join(tmpdir(), "bloodify-gate-"));
  try {
    const program = join(tmp, "port");
    // No time limit: Blood limits each test itself, and a large port may build for long.
    const options = { cwd: port, timeout_ms: 0, env: { BLOOD_NO_VERDICT_CACHE: "1" } };

    // Comes before any of the port's code runs, since a test that can write files could change the port.
    const { detail, fault } = excess(port, allow, options);
    if (!step("permissions", detail)) {
      if (fault) refuseBrokenToolchain();
      return false;
    }
    if (allow.length > 0) {
      print(`warn --allow ${allow.join(", ")}: gate cannot tell how the port uses this, so review it before you trust a pass`);
    }

    for (const args of [["check"], ["test"], ["build", "-o", program]]) {
      const got = run(["blood", ...args], { args: [], stdin: "" }, options);
      if (!step(`blood ${args[0]}`, problem(got, 0))) {
        refuseBrokenToolchain();
        return false;
      }
    }

    // Comes before the port's replay.
    refuseChangedOriginal(trace, ignoreStderr);

    const replayed = replay(trace, [program], { ignoreStderr });
    const passed = step(`replay of ${count(trace.cases)}`, failures(replayed).length > 0 ? formatResults(replayed) : "");
    warn(trace.cases);
    if (!passed || inputs === undefined) return passed;

    const held = record(inputs, trace.header);
    if (held.rejected.length > 0) {
      throw new UsageError(`the original is unusable on the held-out inputs\n${held.rejected.join("\n")}`);
    }
    const unseen = failures(replay(held.trace, [program], { ignoreStderr }));
    const ok = step(`held-out replay of ${count(inputs)}`, unseen.map(withoutContents).join("\n"));
    warn(held.trace.cases);
    return ok;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** A wrong folder or a changed original must not be blamed on the port. */
export function refuseChangedOriginal(trace: Trace, ignoreStderr: boolean): void {
  const drift = replay(trace, trace.header.cmd, { ignoreStderr });
  if (failures(drift).length === 0) return;
  throw new UsageError(
    `the original no longer reproduces the trace. Run this in the folder where you ran record, or record again\n${formatResults(drift)}`,
  );
}

function readHeldOut(file: string, port: string, trace: Trace): Input[] {
  refuseInside(file, port, "the --port folder");
  if (trace.header.fixture !== undefined) refuseInside(file, trace.header.fixture, "the fixture folder");
  // A case name can say what the case tests, so gate never prints one from here.
  const inputs = parseInputs(readFileSync(file, "utf8"), file).map(({ args, stdin }) => ({ args, stdin }));
  refuseRecorded(inputs, trace);
  return inputs;
}

/** An agent that works in the port folder could read the held-out answers there. */
function refuseInside(file: string, folder: string, name: string): void {
  const root = realpathSync.native(folder);
  // A link counts as inside when either the link or its target is.
  const places = [realpathSync.native(file), join(realpathSync.native(dirname(file)), basename(file))];
  for (const place of places) {
    const path = relative(root, place);
    if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)) {
      throw new UsageError(`--held-out ${file} is inside ${name}, where the porting agent can read it`);
    }
  }
}

function refuseRecorded(inputs: Input[], trace: Trace): void {
  const key = ({ args, stdin }: Input) => JSON.stringify([args, decode(stdin).toString("base64")]);
  const recorded = new Map(trace.cases.map((c) => [key(c), c.id]));
  const seen = inputs.flatMap((input, i) => {
    const id = recorded.get(key(input));
    return id === undefined ? [] : [`held-out c${i + 1} is trace ${id}`];
  });
  if (seen.length > 0) throw new UsageError(`held-out cases must not appear in the trace\n${seen.join("\n")}`);
}

/** Without this, a missing Clang would read as a bug in the port. */
export function refuseBrokenToolchain(): void {
  const broken = doctor().filter((c) => c.status !== "ok");
  if (broken.length === 0) return;
  throw new UsageError(`the Blood toolchain itself fails bloodify doctor, so the port was not judged\n${formatChecks(broken)}`);
}

const failures = (results: CaseResult[]) => results.filter((r) => !r.pass);

/** Names what differs but not the values, so that gate output does not give held-out answers away. */
const withoutContents = ({ id, fault, diffs }: CaseResult) =>
  `${id}: ${fault ?? `different ${diffs.map((d) => d.field).join(", ")}`}`;

const count = (cases: unknown[]) => `${cases.length} ${cases.length === 1 ? "case" : "cases"}`;
