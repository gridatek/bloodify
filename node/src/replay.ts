import { run } from "./run.ts";
import { decode } from "./trace.ts";
import type { Output, Stream, Trace } from "./trace.ts";

/** Blood programs exit 101 on a trap, which is always a bug in the port. */
export const TRAP_EXIT = 101;

export type Diff =
  | { field: "exit"; expected: number; actual: number }
  | { field: "stdout" | "stderr"; expected: Stream; actual: Stream };
export type CaseResult = { id: string; name?: string; pass: boolean; fault?: string; diffs: Diff[] };
export type ReplayOptions = { ignoreStderr?: boolean };

export function replay(trace: Trace, cmd: string[], options: ReplayOptions = {}): CaseResult[] {
  const { env, timeout_ms } = trace.header;
  return trace.cases.map((c) => {
    const named = c.name === undefined ? { id: c.id } : { id: c.id, name: c.name };
    const actual = run(cmd, c, { env, timeout_ms });
    if ("fault" in actual) return { ...named, pass: false, fault: actual.fault, diffs: [] };
    const diffs = diff(c.out, actual, options);
    if (actual.exit === TRAP_EXIT) {
      return { ...named, pass: false, fault: `trapped (exit ${TRAP_EXIT})`, diffs };
    }
    return { ...named, pass: diffs.length === 0, diffs };
  });
}

export function diff(expected: Output, actual: Output, options: ReplayOptions = {}): Diff[] {
  const diffs: Diff[] = [];
  if (expected.exit !== actual.exit) {
    diffs.push({ field: "exit", expected: expected.exit, actual: actual.exit });
  }
  for (const field of ["stdout", "stderr"] as const) {
    if (field === "stderr" && options.ignoreStderr) continue;
    if (!decode(expected[field]).equals(decode(actual[field]))) {
      diffs.push({ field, expected: expected[field], actual: actual[field] });
    }
  }
  return diffs;
}

export function summarize(results: CaseResult[]) {
  const failed = results.filter((r) => !r.pass).length;
  return { pass: failed === 0, total: results.length, failed, cases: results };
}

/** Only the cases that failed, then the totals. */
export function formatResults(results: CaseResult[]): string {
  const { total, failed } = summarize(results);
  return [...results.filter((r) => !r.pass).flatMap((r) => formatResult(r, title(r))), `${total} cases, ${failed} failed`].join("\n");
}

/** The name is quoted, so that a line break in it cannot look like another result. */
export const title = ({ id, name }: Pick<CaseResult, "id" | "name">): string => (name === undefined ? id : `${id} ${JSON.stringify(name)}`);

export const formatResult = ({ fault, diffs }: CaseResult, name: string): string[] => [
  `FAIL ${name}${fault ? `: ${fault}` : ""}`,
  ...diffs.flatMap(formatDiff),
];

function formatDiff(d: Diff): string[] {
  if (d.field === "exit") return [`  exit: expected ${d.expected}, got ${d.actual}`];
  const [expected, actual] = [show(d.expected), show(d.actual)];
  let at = 0;
  while (at < expected.length && expected[at] === actual[at]) at++;
  return [
    `  ${d.field}: differs at character ${at}`,
    `    expected ${excerpt(expected, at)}`,
    `    got      ${excerpt(actual, at)}`,
  ];
}

const show = (s: Stream): string => (typeof s === "string" ? s : `b64:${s.b64}`);

/** The text around `at`, quoted, with `...` where it was cut. */
function excerpt(text: string, at: number): string {
  const [from, to] = [Math.max(0, at - 20), at + 60];
  return (from > 0 ? "..." : "") + JSON.stringify(text.slice(from, to)) + (to < text.length ? "..." : "");
}
