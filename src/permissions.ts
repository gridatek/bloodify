import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { problem } from "./doctor.ts";
import { run } from "./run.ts";
import type { RunOptions } from "./run.ts";
import { decode, UsageError } from "./trace.ts";

/** What a port gets only when whoever runs `gate` allows it. */
export const ALLOWABLE = ["Fs", "Net", "Process", "Db", "Ffi"];

/** Host access that lets a port neither run another program nor reach files. */
const HARMLESS = ["Env", "Stdio", "Tty", "Clock", "Random", "Scheduler"];

type Member = { name: string; dir: string };
type Blood = (cwd: string, ...args: string[]) => { json: any; fault: string };

/**
 * Why the port could reach more than it is allowed to, or "" when it cannot.
 * Covers every package in the port's workspace, because `blood test` runs the tests of all of them.
 * `fault` is set when Blood refuses the packages. Throws UsageError when Blood gives no usable answer.
 */
export function excess(port: string, allow: string[], options: RunOptions): { detail: string; fault: boolean } {
  const blood: Blood = (cwd, ...args) => {
    const got = run(["blood", ...args, "--json"], { args: [], stdin: "" }, { ...options, cwd });
    // Blood exits 1 when a package is wrong. Anything else, such as a pinned toolchain that is missing, says nothing about the port.
    if ("exit" in got && got.exit === 1) return { json: undefined, fault: problem(got, 0) };
    const detail = problem(got, 0);
    if (detail) throw new UsageError(`blood ${args.join(" ")} failed, so the port was not judged\n${detail}`);
    try {
      return { json: JSON.parse(decode(got.stdout).toString()), fault: "" };
    } catch {
      throw unusable(args.join(" "));
    }
  };

  const graph = blood(port, "pkg", "graph");
  if (graph.fault) return { detail: graph.fault, fault: true };
  const { root, members }: { root: string; members: Member[] } = graph.json ?? {};
  const named = (m: Member) => typeof m?.name === "string" && typeof m.dir === "string";
  if (typeof root !== "string" || !Array.isArray(members) || !members.every(named)) throw unusable("pkg graph");
  const folder = realpathSync.native(port);
  if (!members.some(({ dir }) => realpathSync.native(join(root, dir)) === folder)) {
    return { detail: `${port} is not a member of the workspace in ${root}`, fault: false };
  }

  const found: string[] = [];
  for (const { name, dir } of members) {
    const info = blood(port, "pkg", "info", name);
    if (info.fault) return { detail: info.fault, fault: true };
    // Blood leaves ffi_deps out when there are none.
    const { caps, allow_ffi, ffi_deps = [] }: { caps: string[]; allow_ffi: boolean; ffi_deps?: string[] } = info.json ?? {};
    if (!Array.isArray(caps) || typeof allow_ffi !== "boolean" || !Array.isArray(ffi_deps)) throw unusable(`pkg info ${name}`);

    // Blood reports `caps: []` and no `caps` alike, and no `caps` means no limit.
    if (caps.length === 0) found.push(`${name}: package.blood must list its caps, such as caps: [.Env, .Stdio]`);
    for (const cap of caps) {
      if (!HARMLESS.includes(cap) && !allow.includes(cap)) found.push(`${name}: caps has .${cap}${hint(cap)}`);
    }
    if (!allow.includes("Ffi")) {
      if (allow_ffi) found.push(`${name}: ffi lets it call C code${hint("Ffi")}`);
      if (ffi_deps.length > 0) found.push(`${name}: allow_ffi lets ${ffi_deps.join(", ")} call C code${hint("Ffi")}`);
    }
    if (grantsTests(blood, readFileSync(join(root, dir, "package.blood"), "utf8"))) {
      found.push(`${name}: test_caps would let a test change the port or read files`);
    }
  }
  return { detail: found.join("\n"), fault: false };
}

// Blood ends a comment at \r or \n. Matching that end means that no match can start inside one.
const SPACE = String.raw`(?:\s|//[^\r\n]*[\r\n])*`;
const OPENING = new RegExp(String.raw`^(?:\s|#![^\r\n]*[\r\n]|//[^\r\n]*[\r\n])*Package\s*\{`);
const EMPTY = new RegExp(String.raw`^(?:r#)?test_caps${SPACE}:${SPACE}\[${SPACE}\]`);
const DUPLICATE = /: (\d+):(\d+): duplicate field `test_caps`/;

/**
 * Whether a manifest that Blood accepts has a `test_caps` that is not empty. No report shows that field, and searching the
 * text for it would trip over strings and comments. So add the field once more, and let Blood say whether and where it repeats.
 */
function grantsTests(blood: Blood, manifest: string): boolean {
  const dir = mkdtempSync(join(tmpdir(), "bloodify-manifest-"));
  try {
    const repeated = (fields: string): { text: string; at: RegExpExecArray | null } => {
      const text = manifest.replace(OPENING, (opening) => `${opening} ${fields}\n`);
      writeFileSync(join(dir, "package.blood"), text);
      return { text, at: DUPLICATE.exec(blood(dir, "pkg", "graph").fault) };
    };
    const { text, at } = repeated("test_caps: [],");
    if (at) {
      // Blood counts columns in code points.
      const [first = "", ...rest] = text.split("\n").slice(Number(at[1]) - 1);
      return !EMPTY.test([[...first].slice(Number(at[2]) - 1).join(""), ...rest].join("\n"));
    }
    // No answer only means no test_caps if Blood does report a field that repeats.
    if (!repeated("test_caps: [], test_caps: [],").at) throw unusable("pkg graph");
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const unusable = (args: string) =>
  new UsageError(`blood ${args} did not answer as bloodify expects, so the port was not judged. Run bloodify doctor`);

const hint = (cap: string) =>
  ALLOWABLE.includes(cap) ? `. If the original needs it, run gate with --allow ${cap}` : ", which gate does not know";
