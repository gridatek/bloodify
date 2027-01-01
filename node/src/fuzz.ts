import { record } from "./record.ts";
import { diff, formatResult, replay } from "./replay.ts";
import type { CaseResult } from "./replay.ts";
import { decode, encode } from "./trace.ts";
import type { Case, Input, Trace } from "./trace.ts";

export type FuzzOptions = { trace: Trace; cmd: string[]; runs: number; seed: number; changeArgs: boolean; ignoreStderr: boolean };
/** An input on which the port differs, and how. */
export type Difference = { input: Input; result: CaseResult };
export type Fuzzed = {
  matched: number;
  differed: number;
  /** Why the original could not be used, for each input that was skipped. */
  skipped: string[];
  /** What differed, after shortening. Inputs that became the same are here once. */
  differences: Difference[];
  /** Whether the original ever did something else after only stdin had changed. */
  stdinMatters: boolean;
};

/** How many differing inputs to shorten, and how many shorter ones to try for each. */
const SHORTEN = 10;
const TRIES = 60;

/** Compare the port with the original on inputs made from the recorded ones. */
export function fuzz({ trace, cmd, runs, seed, changeArgs, ignoreStderr }: FuzzOptions): Fuzzed {
  const made = generate(trace.cases, { runs, seed, changeArgs });
  const { header } = trace;
  const { trace: usable, rejected } = record(made.map((m) => m.input), header);
  const results = replay(usable, cmd, { ignoreStderr });
  const failed = usable.cases.flatMap((c, i) => (results[i]!.pass ? [] : [{ input: inputOf(c), result: results[i]! }]));

  const compare = (input: Input): Difference | undefined => {
    const again = record([input], header);
    const [result] = replay(again.trace, cmd, { ignoreStderr });
    return result === undefined || result.pass ? undefined : { input, result };
  };
  const differences = new Map<string, Difference>();
  for (const [i, found] of failed.entries()) {
    const shortest = i < SHORTEN ? shorten(found, compare) : found;
    if (!differences.has(key(shortest.input))) differences.set(key(shortest.input), shortest);
  }
  const from = new Map(made.map((m) => [key(m.input), m.from]));
  const didTheSame = (c: Case) => diff(from.get(key(c))!.out, c.out, { ignoreStderr }).length === 0;
  return {
    matched: usable.cases.length - failed.length,
    differed: failed.length,
    skipped: rejected.map((why) => why.replace(/^c\d+: /, "")),
    differences: [...differences.values()],
    stdinMatters: changeArgs || usable.cases.length === 0 || !usable.cases.every(didTheSame),
  };
}

export function formatFuzzed({ matched, differed, skipped, differences, stdinMatters }: Fuzzed): string {
  const out = differences.flatMap(({ input, result }) => formatResult(result, JSON.stringify(input)));
  const total = matched + differed + skipped.length;
  out.push(`${total} inputs: ${matched} matched, ${differed} differed, ${skipped.length} skipped`);
  if (differences.length < differed) out.push(`note: some of them shortened to the same input, so ${differences.length} are listed`);
  if (skipped.length > 0) out.push(`note: an input is skipped when the original is unstable, times out or exits 101. The first one: ${skipped[0]}`);
  if (!stdinMatters) out.push("note: the original did the same whatever was on stdin, so this tested little. See --args");
  return out.join("\n");
}

/** Input lines, as `record` reads them. */
export const formatInputs = ({ differences }: Fuzzed): string => differences.map(({ input }) => JSON.stringify(input) + "\n").join("");

const inputOf = ({ args, stdin }: Input): Input => ({ args, stdin });
const key = ({ args, stdin }: Input) => JSON.stringify([args, encode(decode(stdin))]);

// Below, bytes are strings with one character per byte, so that text and bytes that are not UTF-8 are changed alike.
const toBytes = (text: string) => Buffer.from(text).toString("latin1");
const fromBytes = (bytes: string) => Buffer.from(bytes, "latin1").toString();

const lines = (bytes: string): string[] => bytes.match(/[^\n]*\n|[^\n]+/g) ?? [];
/** Words, numbers, runs of bytes above 127, and every other byte by itself. */
const pieces = (bytes: string): string[] => bytes.match(/[A-Za-z]+|[0-9]+|[\x80-\xff]+|[^]/g) ?? [];

/** What programs often get wrong. The last three cannot be in an argument. */
const SPECIAL = [
  "0", "1", "-1", "00", "01", "10", "2147483648", "9007199254740993", "18446744073709551616", "a", "Z", "_", "-", ".", ",", ":", "=", "#",
  '"', "'", "\\", "/", " ", "\t", "\n", "\r", "\r\n",
  ...["é", "\u0130", "\u00a0", "\u2028", "\ufeff", "😀"].map(toBytes), "\x00", "\xff", "\xe2\x82",
];
const ARG_SPECIAL = SPECIAL.slice(0, -3);

export type Made = { input: Input; from: Case };

/** New inputs, all different. The Blood version must make the same ones, so every choice comes from `below`, in this order. */
export function generate(cases: Case[], { runs, seed, changeArgs }: { runs: number; seed: number; changeArgs: boolean }): Made[] {
  const below = random(seed);
  const pick = <T>(from: T[]): T => from[below(from.length)]!;
  const stdins = cases.map((c) => decode(c.stdin).toString("latin1"));
  const argLists = cases.map((c) => c.args.map(toBytes));
  const unique = (all: string[]) => [...new Set(all)];
  const [knownLines, knownPieces] = [unique(stdins.flatMap(lines)), unique(stdins.flatMap(pieces))];
  const [knownArgs, knownArgPieces] = [unique(argLists.flat()), unique(argLists.flat().flatMap(pieces))];

  function change(units: string[], known: string[], special: string[], tweak: (unit: string) => string): string[] {
    const fresh = () => pick(known.length === 0 || (special.length > 0 && below(2) === 0) ? special : known);
    const how = units.length === 0 ? 0 : below(6);
    const at = below(units.length + (how === 0 ? 1 : 0));
    const [before, unit, after] = [units.slice(0, at), units[at]!, units.slice(at + 1)];
    if (how === 0) return [...before, fresh(), ...units.slice(at)];
    if (how === 1) return [...before, fresh(), ...after];
    if (how === 2) return [...before, tweak(unit), ...after];
    // Nearly the same twice, for programs that sort, compare or count.
    if (how === 3) return [...before, unit, tweak(unit), ...after];
    if (how === 4) return [...before, ...after.slice(below(3))];
    const other = below(units.length);
    return units.map((u, i) => (i === at ? units[other]! : i === other ? unit : u));
  }
  /** One more digit, or another case for the first letter. */
  function tweakPiece(piece: string): string {
    if (/[0-9]/.test(piece)) return below(2) === 0 ? "0" + piece : piece + below(10);
    if (!/[A-Za-z]/.test(piece)) return piece;
    // The cases of an ASCII letter are 32 apart.
    return String.fromCharCode(piece.charCodeAt(0) ^ 32) + piece.slice(1);
  }
  const changePieces = (bytes: string, known: string[], special: string[]) => change(pieces(bytes), known, special, tweakPiece).join("");
  const tweakLine = (line: string) => changePieces(line, knownPieces, SPECIAL);
  const changeStdin = (stdin: string): string =>
    below(2) === 0 && knownLines.length > 0 ? change(lines(stdin), knownLines, [], tweakLine).join("") : changePieces(stdin, knownPieces, SPECIAL);
  const tweakArg = (arg: string) => changePieces(arg, knownArgPieces, ARG_SPECIAL);
  function changeArgList(args: string[]): string[] {
    if (args.length === 0 || below(2) === 0) return change(args, knownArgs, ARG_SPECIAL, tweakArg);
    const at = below(args.length);
    return args.map((arg, i) => (i === at ? tweakArg(arg) : arg));
  }

  const seen = new Set(cases.map(key));
  const out: Made[] = [];
  while (out.length < runs) {
    const base = below(cases.length);
    const from = cases[base]!;
    let args = argLists[base]!;
    let stdin = stdins[below(2) === 0 ? base : below(cases.length)]!;
    for (let changes = 1 + below(4); changes > 0; changes--) {
      if (changeArgs && below(2) === 0) args = changeArgList(args);
      else stdin = changeStdin(stdin);
    }
    const input = { args: changeArgs ? args.map(fromBytes) : from.args, stdin: encode(Buffer.from(stdin, "latin1")) };
    if (seen.has(key(input))) continue;
    seen.add(key(input));
    out.push({ input, from });
  }
  return out;
}

/**
 * Leave out lines, then pieces, of stdin while the port still differs. Stops as soon as the port times out, because
 * every further try could take as long.
 */
function shorten(found: Difference, compare: (input: Input) => Difference | undefined): Difference {
  if (timedOut(found)) return found;
  let tries = TRIES;
  for (const split of [lines, pieces]) {
    let units = split(decode(found.input.stdin).toString("latin1"));
    for (let size = units.length; size > 0; size = Math.floor(size / 2)) {
      for (let at = 0; at < units.length; ) {
        if (tries-- === 0) return found;
        const fewer = [...units.slice(0, at), ...units.slice(at + size)];
        const shorter = compare({ args: found.input.args, stdin: encode(Buffer.from(fewer.join(""), "latin1")) });
        if (shorter === undefined) at += size;
        else if (timedOut(shorter)) return found;
        else [found, units] = [shorter, fewer];
      }
    }
  }
  return found;
}

const timedOut = ({ result }: Difference): boolean => result.fault?.startsWith("timed out") ?? false;

/** mulberry32, which needs only 32-bit arithmetic. Returns a number below `n`. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
