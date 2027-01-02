import { runner } from "./fixture.ts";
import { decode } from "./trace.ts";
import type { Change, Output, Stream, Trace } from "./trace.ts";

/** Blood programs exit 101 on a trap, which is always a bug in the port. */
export const TRAP_EXIT = 101;

export type Diff =
  | { field: "exit"; expected: number; actual: number }
  | { field: "stdout" | "stderr"; expected: Stream; actual: Stream }
  /** Only the changes that are not the same in both. */
  | { field: "files"; expected: Change[]; actual: Change[] };
export type CaseResult = { id: string; name?: string; pass: boolean; fault?: string; diffs: Diff[] };
export type ReplayOptions = { ignoreStderr?: boolean };

export function replay(trace: Trace, cmd: string[], options: ReplayOptions = {}): CaseResult[] {
  const run = runner(cmd, trace.header);
  return trace.cases.map((c) => {
    const named = c.name === undefined ? { id: c.id } : { id: c.id, name: c.name };
    const actual = run(c);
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
  const [want, got] = [expected.files ?? [], actual.files ?? []];
  const missing = want.filter((a) => !got.some((b) => same(a, b)));
  const extra = got.filter((b) => !want.some((a) => same(a, b)));
  if (missing.length + extra.length > 0) diffs.push({ field: "files", expected: missing, actual: extra });
  return diffs;
}

const same = (a: Change, b: Change) => a.path === b.path && a.kind === b.kind && decode(a.data ?? "").equals(decode(b.data ?? ""));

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
  if (d.field === "files") return formatFiles(d.expected, d.actual);
  return formatStreams(d.field, d.expected, d.actual);
}

const DID = { file: "written", folder: "a folder", link: "a link", other: "a special file", gone: "deleted" };

/** One difference for each path. The path is quoted, so that a line break in it cannot look like another result. */
function formatFiles(expected: Change[], actual: Change[]): string[] {
  return [...new Set([...expected, ...actual].map((c) => c.path))].flatMap((path) => {
    const [want, got] = [expected, actual].map((all) => all.find((c) => c.path === path));
    const name = `file ${JSON.stringify(path)}`;
    if (want !== undefined && want.kind === got?.kind) return formatStreams(name, want.data ?? "", got.data ?? "");
    return [`  ${name}: expected ${want ? DID[want.kind] : "no change"}, got ${got ? DID[got.kind] : "no change"}`];
  });
}

function formatStreams(name: string, expectedStream: Stream, actualStream: Stream): string[] {
  const [expected, actual] = [show(expectedStream), show(actualStream)];
  let at = 0;
  while (at < expected.length && expected[at] === actual[at]) at++;
  return [
    `  ${name}: differs at character ${at}`,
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
