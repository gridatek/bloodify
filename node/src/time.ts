import { spawnSync } from "node:child_process";
import { stage } from "./fixture.ts";
import { refuseChangedOriginal } from "./gate.ts";
import type { RunOptions } from "./run.ts";
import { decode, UsageError } from "./trace.ts";
import type { Case, Trace } from "./trace.ts";

/** Milliseconds of each run of one case. */
export type Times = { id: string; runs: number[] };

const RUNS = 10;
/** A case that takes less than this many times the fastest one is mostly startup. */
const LONG = 2;
/** How far from equal the whole range must be to call a port faster or slower. */
const CLEAR = 1.1;

/** Time the original, and the port when there is one, on every case. Returns the times of each, in that order. */
export function measure(trace: Trace, port: string[] | undefined, ignoreStderr: boolean): Times[][] {
  // Also the original's warm-up. The port's is the replay.
  refuseChangedOriginal(trace, ignoreStderr);
  const cmds = [trace.header.cmd, ...(port === undefined ? [] : [port])];
  const stages = cmds.map((cmd) => stage(cmd, trace.header));
  const times = cmds.map(() => trace.cases.map(({ id }): Times => ({ id, runs: [] })));
  // All cases once, then all again, so that a machine that slows down widens every range instead of shifting some.
  for (let n = 0; n < RUNS; n++) {
    for (const [i, c] of trace.cases.entries()) {
      for (const [who, inPlace] of stages.entries()) {
        times[who]![i]!.runs.push(inPlace((cmd, options) => timeCase(cmd, c, options)));
      }
    }
  }
  return times;
}

/** Output is thrown away, because reading it can take longer than a fast program. */
function timeCase([file = "", ...args]: string[], c: Case, { env, timeout_ms, cwd }: RunOptions): number {
  const options = {
    input: decode(c.stdin),
    stdio: ["pipe", "ignore", "ignore"] as ["pipe", "ignore", "ignore"],
    cwd,
    env: { ...process.env, ...env },
    timeout: timeout_ms,
    killSignal: "SIGKILL" as const,
  };
  const start = process.hrtime.bigint();
  const { status } = spawnSync(file, [...args, ...c.args], options);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  if (status !== c.out.exit) throw new UsageError(`${c.id}: ${file} timed out or ended differently while it was timed`);
  return ms;
}

/** What `replay --time` prints. */
export function formatComparison(original: Times[], port: Times[]): string {
  const [from, to] = [startup(original).ms, startup(port).ms];
  const lines = original.flatMap(({ id, runs }, i) => {
    const other = port[i]!.runs;
    if (median(runs) < LONG * from && median(other) < LONG * to) return [];
    const ratios = runs.map((ms, n) => ratio(ms - from, other[n]! - to)).sort((a, b) => a - b);
    const verdict = compare(ratios[1]!, ratios[ratios.length - 2]!);
    return [`  ${id}: original ${fixed(median(runs) - from)} ms, port ${fixed(median(other) - to)} ms: ${verdict}`];
  });
  const short = original.length - lines.length;
  const startups = `original ${fixed(from)} ms, port ${fixed(to)} ms`;
  if (lines.length === 0) {
    return `time: not compared, every case is mostly startup (${startups})\n${ADVICE}`;
  }
  return [
    `time, without startup (${startups}):`,
    ...lines,
    ...(short > 0 ? [`  ${mostlyStartup(short)}, not compared`] : []),
    "note: times change with the machine and the input. Run it again later, and trust only what stays the same",
  ].join("\n");
}

/** What `worth-it` prints. */
export function formatWorth(original: Times[]): string {
  const fastest = startup(original);
  const share = (ms: number) => `${fixed(ms)} ms, at most ${Math.round((100 * fastest.ms) / ms)}% is startup`;
  const medians = original.map(({ id, runs }) => ({ id, ms: median(runs) }));
  const long = medians.filter(({ ms }) => ms >= LONG * fastest.ms);
  const head = `${original.length} cases, the original ran ${RUNS} times on each`;
  if (long.length === 0) {
    return [
      head,
      `cannot tell how much is startup: no case takes twice as long as the fastest one (${fastest.id}, ${fixed(fastest.ms)} ms)`,
      "Either all of them are mostly startup, or even the fastest one does a lot of work",
      ADVICE,
    ].join("\n");
  }
  return [
    head,
    `startup takes at most ${fixed(fastest.ms)} ms, the time of the fastest case (${fastest.id})`,
    ...long.map(({ id, ms }) => `  ${id}: ${share(ms)}`),
    `  ${mostlyStartup(medians.length - long.length)}`,
    "note: the rest is the program's own work. This cannot predict whether a port would do it faster",
  ].join("\n");
}

const ADVICE = "hint: record one very small input and one that takes much longer";

const mostlyStartup = (cases: number) => (cases === 1 ? "1 case is mostly startup" : `${cases} cases are mostly startup`);

/** A program's fastest case counts as its startup. */
const startup = (times: Times[]) =>
  times.map(({ id, runs }) => ({ id, ms: median(runs) })).reduce((a, b) => (b.ms < a.ms ? b : a));

/** How many times longer the original took. Infinite when the port took no longer than its startup, and 0 for the original. */
const ratio = (original: number, port: number) => (original <= 0 ? 0 : port <= 0 ? Infinity : original / port);

function compare(low: number, high: number): string {
  if (low === Infinity) return "port faster, but too close to its startup to say how much";
  if (high === 0) return "port slower, but the original is too close to its startup to say how much";
  if (low > CLEAR) return `port ${range(low, high)} times faster`;
  if (high < 1 / CLEAR) return `port ${range(1 / high, 1 / low)} times slower`;
  return "no clear difference";
}

const range = (low: number, high: number) => (high === Infinity ? `more than ${fixed(low)}` : `${fixed(low)} to ${fixed(high)}`);

function median(runs: number[]): number {
  const sorted = [...runs].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/** One digit after the point, and never below zero. Rounded before `toFixed`, so that Blood can do the same. */
const fixed = (value: number) => (Math.round(Math.max(0, value) * 10) / 10).toFixed(1);
