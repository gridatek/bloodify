import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { problem } from "./doctor.ts";
import { run } from "./run.ts";
import type { RunOptions } from "./run.ts";
import { decode, UsageError } from "./trace.ts";

/** What a port gets only when whoever runs `check` or `gate` allows it. */
export const ALLOWABLE = ["Fs", "Net", "Process", "Db", "Ffi"];

/** Host access that lets a port neither run another program nor reach files. */
export const HARMLESS = ["Env", "Stdio", "Tty", "Clock", "Random", "Scheduler"];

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
  const named = (m: Member) => isText(m?.name) && isText(m.dir);
  if (!isText(root) || !Array.isArray(members) || members.length === 0 || !members.every(named)) throw unusable("pkg graph");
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
    const usable = [caps, ffi_deps].every((list) => Array.isArray(list) && list.every(isText)) && typeof allow_ffi === "boolean";
    if (!usable) throw unusable(`pkg info ${name}`);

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
const EMPTY = new RegExp(String.raw`^${SPACE}:(?:${SPACE}\()*${SPACE}\[${SPACE}\]`);
const DUPLICATE = /: (\d+):(\d+): duplicate field `test_caps`/;

/**
 * Whether a manifest that Blood accepts has a `test_caps` that is not empty. No report shows that field, and searching the
 * text for it would trip over strings and comments. So add the field once more, and let Blood say whether and where it repeats.
 */
function grantsTests(blood: Blood, source: string): boolean {
  const manifest = source.replace(/^\uFEFF/, ""); // Blood does not count a byte order mark as a column.
  const dir = mkdtempSync(join(tmpdir(), "bloodify-manifest-"));
  try {
    const repeated = (text: string): RegExpExecArray | null => {
      writeFileSync(join(dir, "package.blood"), text);
      return DUPLICATE.exec(blood(dir, "pkg", "graph").fault);
    };
    // The package opens at the first brace where Blood sees two added fields. An earlier one is in a comment, and adding
    // no newline keeps the addition in there too.
    for (let at = manifest.indexOf("{"); at >= 0; at = manifest.indexOf("{", at + 1)) {
      const add = (fields: string) => `${manifest.slice(0, at + 1)}${fields}${manifest.slice(at + 1)}`;
      if (!repeated(add("test_caps: [], test_caps: [],"))) continue;
      const text = add("test_caps: [],");
      const found = repeated(text);
      if (!found) return false;
      const [, line, column] = found;
      const [first = "", ...rest] = text.split("\n").slice(Number(line) - 1);
      // Blood counts columns in code points.
      const field = /^(?:r#)?test_caps\b(.*)$/s.exec([[...first].slice(Number(column) - 1).join(""), ...rest].join("\n"));
      if (!field) break;
      return !EMPTY.test(field[1]!);
    }
    throw unusable("pkg graph");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const isText = (value: unknown) => typeof value === "string";

const unusable = (args: string) =>
  new UsageError(`blood ${args} did not answer as bloodify expects, so the port was not judged. Run bloodify doctor`);

const hint = (cap: string) =>
  ALLOWABLE.includes(cap) ? `. If the original needs it, the user can allow it with --allow ${cap}` : ", which gate does not know";
