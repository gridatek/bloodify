import { diff, TRAP_EXIT } from "./replay.ts";
import { run } from "./run.ts";
import type { Case, Header, Input, Trace } from "./trace.ts";

export type Recording = { trace: Trace; rejected: string[] };

/** Run every case twice. The trace is only usable when `rejected` is empty. */
export function record(inputs: Input[], options: Pick<Header, "cmd" | "env" | "timeout_ms">): Recording {
  const pass = () => inputs.map((input) => run(options.cmd, input, options));
  // Two full passes, so that state one case leaves behind for another shows up too.
  const [first, second] = [pass(), pass()];

  const cases: Case[] = [];
  const rejected: string[] = [];
  for (const [i, { args, stdin }] of inputs.entries()) {
    const id = `c${i + 1}`;
    const [a, b] = [first[i]!, second[i]!];
    if ("fault" in a) rejected.push(`${id}: ${a.fault}`);
    else if ("fault" in b) rejected.push(`${id}: ${b.fault}`);
    else {
      const unstable = diff(a, b).map((d) => d.field);
      if (unstable.length > 0) rejected.push(`${id}: unstable ${unstable.join(", ")}`);
      else if (a.exit === TRAP_EXIT) rejected.push(`${id}: exits ${TRAP_EXIT}, which replay always fails as a Blood trap`);
      else cases.push({ type: "case", id, args, stdin, out: a });
    }
  }
  return { trace: { header: { type: "header", v: 1, kind: "cli", ...options }, cases }, rejected };
}
