import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gate, refuseBrokenToolchain, refuseChangedOriginal } from "./gate.ts";
import { HARMLESS } from "./permissions.ts";
import { formatResults, replay, summarize } from "./replay.ts";
import { run } from "./run.ts";
import { UsageError } from "./trace.ts";
import type { Trace } from "./trace.ts";

export type PortOptions = {
  trace: Trace;
  /** Where the trace is. */
  file: string;
  /** Folder of the Blood package, which the agent may still have to create. */
  port: string;
  rounds: number;
  agent: string[];
  ignoreStderr: boolean;
  /** Names from ALLOWABLE that the port may use. */
  allow: string[];
};

/** Let the agent work on the port until `check` passes. Returns false when it gives up, and throws UsageError when it cannot go on. */
export function port(options: PortOptions): boolean {
  const { trace, file, port, rounds, agent, ignoreStderr } = options;
  // Before the agent costs anything.
  refuseBrokenToolchain();
  refuseChangedOriginal(trace, ignoreStderr);
  const watched = [file, ...trace.header.cmd].flatMap((path) => {
    const bytes = contents(path);
    return bytes === undefined ? [] : [{ path, bytes }];
  });

  const seen: string[] = [];
  // An earlier run may have left a port that passes, or that fails in a way that the agent should know.
  if (existsSync(join(port, "package.blood"))) {
    console.log("before round 1");
    const failure = check(options);
    if (failure === "") {
      console.log("the port already passes, so the agent was not started");
      return true;
    }
    seen.push(failure);
  }

  console.log(`warn the agent is not sandboxed: it can read, change and delete whatever you can. Keep held-out inputs where it cannot read them`);
  console.log(`warn every round can cost money, and there can be up to ${rounds}`);
  for (let round = 1; round <= rounds; round++) {
    console.log(`round ${round} of ${rounds}`);
    const ended = run(agent, { args: [], stdin: prompt(options, seen.at(-1)) }, { timeout_ms: 0, show: true });
    if ("fault" in ended) console.log(`warn the agent was ${ended.fault}`);
    else if (ended.exit !== 0) console.log(`warn the agent exited ${ended.exit}`);

    for (const { path, bytes } of watched) {
      if (!contents(path)?.equals(bytes)) throw new UsageError(`the agent changed ${path}, so the port was not judged`);
    }
    // Catches a change in a file that the command does not name, such as a module.
    const drift = replay(trace, trace.header.cmd, { ignoreStderr });
    if (!summarize(drift).pass) {
      throw new UsageError(`the original no longer reproduces the trace since the agent ran, so the port was not judged\n${formatResults(drift)}`);
    }

    const failure = check(options);
    if (failure === "") return true;
    if (seen.includes(failure)) {
      console.log("stopped: the same failure came twice");
      return false;
    }
    seen.push(failure);
  }
  console.log(`stopped: check still fails after round ${rounds}`);
  return false;
}

/** The step of `check` that failed, or "" when all passed. */
function check({ trace, port, ignoreStderr, allow }: PortOptions): string {
  let failure = "";
  const print = (text: string) => {
    console.log(text);
    if (text.startsWith("FAIL")) failure = text;
  };
  if (!existsSync(join(port, "package.blood"))) print(`FAIL port: no package.blood in ${port}`);
  else gate({ trace, port, heldOut: undefined, ignoreStderr, allow, print });
  return failure;
}

export function prompt({ trace, file, port, ignoreStderr, allow }: PortOptions, failure: string | undefined): string {
  const flags = [...allow.map((cap) => ` --allow ${cap}`), ...(ignoreStderr ? [" --ignore stderr"] : [])].join("");
  return `Port a command-line program to the Blood language. For any input, the port must print the same ${ignoreStderr ? "stdout" : "stdout and stderr"} as the original, and exit with the same code.${ignoreStderr ? " Its stderr is not compared." : ""}

Original command: ${JSON.stringify(trace.header.cmd)}
Recorded runs of it, one per line: ${file}
Folder for the Blood package: ${port}

${trace.header.fixture === undefined ? "" : `- Every run starts in a fresh copy of this folder, and the port must change the files there as the original does: ${trace.header.fixture}\n`}- Never change the original or the recorded runs, or the work stops. If the original has a bug, port the bug.
- Never hard-code recorded outputs. Port the logic. The port will be tried on other inputs.
- Never look for held-out inputs, and never run bloodify gate.
- Nobody can answer questions while you work. Say at the end what is unclear.
- Follow the bloodify skill if you have it. Otherwise start with: blood guide
- The caps in package.blood may be ${HARMLESS.map((cap) => `.${cap}`).join(", ")}. The user also allows: ${allow.join(", ") || "nothing"}. Only the user can allow more. If the port needs more, stop and say what and why.
- Never use what is allowed to run the original or to read the recorded runs from the port.
- To test the port, run bloodify check with the recorded runs, --port with the folder${flags && `, and${flags}`}. It runs again when you stop.
${failure === undefined ? "" : `\nThe last check failed:\n\n${failure}\n`}`;
}

/** The bytes of a file, or undefined when `path` is not one, as most words of a command are not. */
function contents(path: string): Buffer | undefined {
  try {
    return statSync(path).isFile() ? readFileSync(path) : undefined;
  } catch {
    return undefined;
  }
}
