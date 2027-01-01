import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { problem } from "./doctor.ts";
import { run } from "./run.ts";
import type { RunOptions } from "./run.ts";
import { decode } from "./trace.ts";

/** What a port gets only when whoever runs `gate` allows it. */
export const ALLOWABLE = ["Fs", "Net", "Process", "Db", "Ffi"];

/** Host access that lets a port neither run another program nor reach files. */
const HARMLESS = ["Env", "Stdio", "Tty", "Clock", "Random", "Scheduler"];

type Member = { name: string; dir: string };

/**
 * Why the port could reach more than it is allowed to, or "" when it cannot.
 * Covers every package in the port's workspace, because `blood test` runs the tests of all of them.
 */
export function excess(port: string, allow: string[], options: RunOptions): { broken: boolean; detail: string } {
  const blood = (...args: string[]): { detail: string; json?: any } => {
    const got = run(["blood", ...args, "--json"], { args: [], stdin: "" }, { ...options, cwd: port });
    const detail = problem(got, 0);
    if (detail) return { detail };
    try {
      return { detail, json: JSON.parse(decode(got.stdout).toString()) };
    } catch {
      return { detail: `blood ${args.join(" ")} did not print JSON` };
    }
  };

  const graph = blood("pkg", "graph");
  if (graph.detail) return { broken: true, detail: graph.detail };
  const { root, members }: { root: string; members: Member[] } = graph.json ?? {};
  const named = (m: Member) => typeof m?.name === "string" && typeof m.dir === "string";
  if (typeof root !== "string" || !Array.isArray(members) || !members.every(named)) {
    return { broken: true, detail: "blood pkg graph does not report root and members" };
  }
  const folder = realpathSync.native(port);
  if (!members.some(({ dir }) => realpathSync.native(join(root, dir)) === folder)) {
    return { broken: false, detail: `${port} is not a member of the workspace in ${root}` };
  }

  const found = mentions(join(root, "workspace.blood"), "workspace.blood", allow);
  for (const { name, dir } of members) {
    const info = blood("pkg", "info", name);
    if (info.detail) return { broken: true, detail: info.detail };
    const { caps, allow_ffi }: { caps: string[]; allow_ffi: boolean } = info.json ?? {};
    // A renamed field must not read as "no C code".
    if (!Array.isArray(caps) || typeof allow_ffi !== "boolean") {
      return { broken: true, detail: `blood pkg info ${name} does not report caps and allow_ffi` };
    }
    // Blood reports `caps: []` and no `caps` alike, and no `caps` means no limit.
    if (caps.length === 0) found.push(`${name}: package.blood must list its caps, such as caps: [.Env, .Stdio]`);
    for (const cap of caps) {
      if (!HARMLESS.includes(cap) && !allow.includes(cap)) found.push(`${name}: caps has .${cap}${hint(cap)}`);
    }
    if (allow_ffi && !allow.includes("Ffi")) found.push(`${name}: ffi lets it call C code${hint("Ffi")}`);
    found.push(...mentions(join(root, dir, "package.blood"), name, allow));
  }
  return { broken: false, detail: found.join("\n") };
}

/** Every mention of the field that does not turn it off. */
const granted = (field: string) => new RegExp(`\\b${field}\\b(?!\\s*:\\s*(?:false\\b|\\[\\s*\\]))`);

/** Fields that Blood's reports leave out. A comment that names one is refused too, which is the safe side. */
function mentions(file: string, name: string, allow: string[]): string[] {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  if (granted("test_caps").test(text)) found.push(`${name}: test_caps would let a test change the port or read files`);
  const ffi = granted("allow_(?:ffi|callbacks)").exec(text);
  if (ffi && !allow.includes("Ffi")) found.push(`${name}: ${ffi[0]} lets a dependency call C code${hint("Ffi")}`);
  return found;
}

const hint = (cap: string) =>
  ALLOWABLE.includes(cap) ? `. If the original needs it, run gate with --allow ${cap}` : ", which gate does not know";
