import { spawnSync } from "node:child_process";
import { decode, encode, UsageError } from "./trace.ts";
import type { Input, Output, Stream } from "./trace.ts";

/** The program never exited by itself. The streams hold what it printed until then. */
export type Fault = { fault: string; stdout: Stream; stderr: Stream };
export type RunOptions = { timeout_ms: number; env?: Record<string, string>; cwd?: string; show?: boolean };

/** Run `cmd` on one case. `env` is laid over the current environment. With `show`, the output goes to the terminal instead of the result. */
export function run(cmd: string[], input: Input, options: RunOptions): Output | Fault {
  const [file = "", ...args] = cmd;
  const result = spawnSync(file, [...args, ...input.args], {
    input: decode(input.stdin),
    stdio: options.show ? ["pipe", "inherit", "inherit"] : "pipe",
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    timeout: options.timeout_ms,
    killSignal: "SIGKILL",
    maxBuffer: Infinity,
  });
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
  // EPIPE only means that the program exited without reading all of stdin.
  if (result.error && code !== "ETIMEDOUT" && code !== "EPIPE") {
    throw new UsageError(`cannot run ${file}: ${code ?? result.error.message}`);
  }
  const streams = options.show ? { stdout: "", stderr: "" } : { stdout: encode(result.stdout), stderr: encode(result.stderr) };
  if (code === "ETIMEDOUT") return { fault: `timed out after ${options.timeout_ms} ms`, ...streams };
  if (result.status === null) return { fault: `killed by ${result.signal}`, ...streams };
  return { exit: result.status, ...streams };
}
