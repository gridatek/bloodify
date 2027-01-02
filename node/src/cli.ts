#!/usr/bin/env node
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { analyze, formatAnalysis } from "./analyze.ts";
import { doctor, formatChecks } from "./doctor.ts";
import { formatFuzzed, formatInputs, fuzz } from "./fuzz.ts";
import { gate, refuseChangedOriginal } from "./gate.ts";
import { ALLOWABLE } from "./permissions.ts";
import { port } from "./port.ts";
import { record } from "./record.ts";
import { formatResults, replay, summarize } from "./replay.ts";
import { formatComparison, formatWorth, measure } from "./time.ts";
import { formatTrace, parseInputs, parseTrace, UsageError } from "./trace.ts";
import type { Trace } from "./trace.ts";

const USAGE = `usage:
  bloodify doctor
  bloodify analyze DIR
  bloodify record --inputs in.jsonl --out trace.jsonl [--env NAME]... [--timeout MS] [--fixture DIR] -- <original cmd>
  bloodify replay trace.jsonl [--ignore stderr] [--json | --time] -- <port cmd>
  bloodify worth-it trace.jsonl
  bloodify fuzz trace.jsonl [--runs N] [--seed N] [--out FILE] [--args] [--ignore stderr] -- <port cmd>
  bloodify check trace.jsonl --port <blood pkg> [--ignore stderr] [--allow CAP]...
  bloodify gate trace.jsonl --port <blood pkg> --held-out held.jsonl [--ignore stderr] [--allow CAP]...
  bloodify port trace.jsonl --port <blood pkg> [--rounds N] [--ignore stderr] [--allow CAP]... -- <agent cmd>

exit codes: 0 pass, 1 mismatch or failed step, 2 usage error, broken toolchain or unusable original`;

const SIDE_EFFECTS = "file and network side effects";

// Not for check and gate, which check that the original still reproduces the trace before they judge the port.
const CHANGED_FILES_HINT = "hint: files that the program reads may have changed since record. If so, record again";

function main([verb, ...rest]: string[]): number {
  switch (verb) {
    case "doctor":
      return runDoctor(rest);
    case "analyze":
      return runAnalyze(rest);
    case "record":
      return runRecord(rest);
    case "replay":
      return runReplay(rest);
    case "worth-it":
      return runWorthIt(rest);
    case "fuzz":
      return runFuzz(rest);
    case "check":
    case "gate":
      return runJudge(verb, rest);
    case "port":
      return runPort(rest);
    case "-h":
    case "--help":
      console.log(USAGE);
      return 0;
    default:
      throw new UsageError(verb === undefined ? USAGE : `unknown command "${verb}"\n${USAGE}`);
  }
}

function runDoctor(argv: string[]): number {
  parseArgs({ args: argv, options: {} });
  const checks = doctor();
  console.log(formatChecks(checks));
  return checks.every((c) => c.status === "ok") ? 0 : 2;
}

function runAnalyze(argv: string[]): number {
  const [dir, ...extra] = parseArgs({ args: argv, allowPositionals: true, options: {} }).positionals;
  if (dir === undefined || extra.length > 0) throw new UsageError("analyze needs exactly one folder");
  console.log(formatAnalysis(analyze(dir)));
  return 0;
}

function runRecord(argv: string[]): number {
  const [args, cmd] = splitCommand(argv);
  const { values } = parseArgs({
    args,
    options: {
      inputs: { type: "string" },
      out: { type: "string" },
      env: { type: "string", multiple: true, default: [] },
      timeout: { type: "string", default: "10000" },
      fixture: { type: "string" },
    },
  });
  const { inputs, out, fixture } = values;
  if (inputs === undefined || out === undefined) throw new UsageError("record needs --inputs and --out");
  const timeout_ms = Number(values.timeout);
  if (!Number.isSafeInteger(timeout_ms) || timeout_ms <= 0) {
    throw new UsageError("--timeout must be a positive number of milliseconds");
  }
  const env = Object.fromEntries(
    values.env.map((name) => {
      const value = process.env[name];
      if (value === undefined) throw new UsageError(`--env ${name}: not set`);
      return [name, value];
    }),
  );

  const header = { cmd, env, timeout_ms, ...(fixture === undefined ? {} : { fixture }) };
  const { trace, rejected } = record(parseInputs(readFileSync(inputs, "utf8"), inputs), header);
  if (rejected.length > 0) {
    console.error(`${rejected.join("\n")}\n${rejected.length} cases rejected, ${out} not written`);
    return 1;
  }
  writeFileSync(out, formatTrace(trace));
  console.log(`recorded ${trace.cases.length} cases to ${out}`);
  if (fixture !== undefined) console.log(`note: writes outside the copy of ${fixture} are not caught`);
  return 0;
}

function runReplay(argv: string[]): number {
  const [args, cmd] = splitCommand(argv);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { ignore: { type: "string" }, json: { type: "boolean", default: false }, time: { type: "boolean", default: false } },
  });
  const ignoreStderr = ignoresStderr(values.ignore);
  if (values.json && values.time) throw new UsageError("--time does not work with --json");
  const trace = readTrace(positionals);
  const results = replay(trace, cmd, { ignoreStderr });
  const summary = summarize(results);
  console.log(values.json ? JSON.stringify(summary) : formatResults(results));
  if (!values.json && !summary.pass) console.log(CHANGED_FILES_HINT);
  if (values.time) console.log(summary.pass ? compareTimes(trace, cmd, ignoreStderr) : "time: not compared, because the replay failed");
  return summary.pass ? 0 : 1;
}

/** The port has passed by now, so whatever goes wrong here only means that there are no times. */
function compareTimes(trace: Trace, cmd: string[], ignoreStderr: boolean): string {
  try {
    const [original, port] = measure(trace, cmd, ignoreStderr);
    return formatComparison(original!, port!);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return `time: not compared. ${err.message}`;
  }
}

function runWorthIt(argv: string[]): number {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  const [original] = measure(readTrace(positionals), undefined, false);
  console.log(formatWorth(original!));
  return 0;
}

function runFuzz(argv: string[]): number {
  const [args, cmd] = splitCommand(argv);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      runs: { type: "string", default: "200" },
      seed: { type: "string" },
      out: { type: "string" },
      args: { type: "boolean", default: false },
      ignore: { type: "string" },
    },
  });
  const ignoreStderr = ignoresStderr(values.ignore);
  const runs = Number(values.runs);
  if (!Number.isSafeInteger(runs) || runs <= 0) throw new UsageError("--runs must be a positive number");
  const seed = values.seed === undefined ? randomInt(1, 2 ** 32) : Number(values.seed);
  if (!Number.isSafeInteger(seed) || seed <= 0 || seed >= 2 ** 32) throw new UsageError("--seed must be a number from 1 to 4294967295");
  const trace = readTrace(positionals);
  refuseChangedOriginal(trace, ignoreStderr);
  // First, so that a run that is stopped can be repeated.
  console.log(`seed ${seed}`);
  const fuzzed = fuzz({ trace, cmd, runs, seed, changeArgs: values.args, ignoreStderr });
  console.log(formatFuzzed(fuzzed));
  if (values.out !== undefined) writeFileSync(values.out, formatInputs(fuzzed));
  if (fuzzed.differed > 0) return 1;
  if (fuzzed.skipped.length * 2 > runs) throw new UsageError("most inputs were skipped, so this is not a pass");
  return 0;
}

/** `check` is `gate` without the held-out inputs. */
function runJudge(verb: "check" | "gate", argv: string[]): number {
  let unchecked = SIDE_EFFECTS;
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        port: { type: "string" },
        ...(verb === "gate" ? { "held-out": { type: "string" } } : {}) as { "held-out": { type: "string" } },
        ignore: { type: "string" },
        allow: { type: "string", multiple: true, default: [] },
      },
    });
    const { port, "held-out": heldOut } = values;
    if (port === undefined || (verb === "gate" && heldOut === undefined)) {
      throw new UsageError(verb === "gate" ? "gate needs --port and --held-out" : "check needs --port");
    }
    const ignoreStderr = ignoresStderr(values.ignore);
    const allow = allowed(values.allow);
    const trace = readTrace(positionals);
    unchecked = sideEffects(trace);
    const passed = gate({ trace, port, heldOut, ignoreStderr, allow, print: console.log });
    console.log(`${verb} ${passed ? "passed" : "failed"}`);
    if (verb === "check" && passed) console.log("note: only gate tries held-out inputs");
    return passed ? 0 : 1;
  } finally {
    console.log(`note: ${unchecked} are not checked`);
  }
}

/** `check` in a loop with a coding agent. It has no option for held-out inputs, because the agent would learn from them. */
function runPort(argv: string[]): number {
  const [args, agent] = splitCommand(argv);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: "string" },
      rounds: { type: "string", default: "5" },
      ignore: { type: "string" },
      allow: { type: "string", multiple: true, default: [] },
    },
  });
  if (values.port === undefined) throw new UsageError("port needs --port");
  const rounds = Number(values.rounds);
  if (!Number.isSafeInteger(rounds) || rounds <= 0) throw new UsageError("--rounds must be a positive number");
  const options = { port: values.port, rounds, agent, ignoreStderr: ignoresStderr(values.ignore), allow: allowed(values.allow) };
  const trace = readTrace(positionals);
  const passed = port({ trace, file: positionals[0]!, ...options });
  console.log(`port ${passed ? "passed" : "failed"}`);
  if (passed) console.log(`note: only gate tries held-out inputs\nnote: ${sideEffects(trace)} are not checked`);
  return passed ? 0 : 1;
}

/** What `check`, `gate` and `port` do not see. */
const sideEffects = ({ header }: Trace) =>
  header.fixture === undefined ? SIDE_EFFECTS : `network side effects and writes outside the copy of ${header.fixture}`;

function readTrace([file, ...extra]: string[]): Trace {
  if (file === undefined || extra.length > 0) throw new UsageError("expected exactly one trace file");
  return parseTrace(readFileSync(file, "utf8"), file);
}

function ignoresStderr(ignore: string | undefined): boolean {
  if (ignore !== undefined && ignore !== "stderr") throw new UsageError("--ignore only takes stderr");
  return ignore === "stderr";
}

function allowed(allow: string[]): string[] {
  if (!allow.every((cap) => ALLOWABLE.includes(cap))) throw new UsageError(`--allow takes one of ${ALLOWABLE.join(", ")}`);
  return allow;
}

function splitCommand(argv: string[]): [args: string[], cmd: string[]] {
  const at = argv.indexOf("--");
  if (at < 0 || at === argv.length - 1) throw new UsageError("missing -- <cmd>");
  return [argv.slice(0, at), argv.slice(at + 1)];
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  // Node would exit 1 on an uncaught error, which here means a mismatch.
  process.exitCode = 2;
  // Errors with a code come from parseArgs or the file system. Anything else is a bug and keeps its stack.
  const expected = err instanceof UsageError || (err instanceof Error && "code" in err);
  console.error(expected ? `bloodify: ${err.message}` : err);
}
