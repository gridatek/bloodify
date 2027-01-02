import { isUtf8 } from "node:buffer";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { run } from "./run.ts";
import type { Fault, RunOptions } from "./run.ts";
import { encode, UsageError } from "./trace.ts";
import type { Change, Header, Input, Output } from "./trace.ts";

/** What is at each path in a folder. `data` is a file's contents or where a link leads, and `mode` is for files only. */
type Tree = Map<string, { kind: "file" | "folder" | "link" | "other"; data: Buffer; mode: number }>;

type Options = Pick<Header, "env" | "timeout_ms" | "fixture">;

/** Runs `cmd` on one input at a time. With a fixture, the result says what changed in the copy. */
export function runner(cmd: string[], header: Options): (input: Input) => Output | Fault {
  const inPlace = stage(cmd, header);
  return (input) =>
    inPlace((placed, options, before) => {
      const out = run(placed, input, options);
      if ("fault" in out || before === undefined) return out;
      try {
        return { ...out, files: changes(before, readTree(options.cwd!)) };
      } catch (err) {
        if (!(err instanceof Error)) throw err;
        return { fault: `left files that cannot be read: ${"code" in err ? err.code : err.message}`, stdout: out.stdout, stderr: out.stderr };
      }
    });
}

/** Calls `start` for each run. With a fixture, `cwd` is a fresh copy of it, made before `start` and removed after it, and `before` is what it held. */
export function stage(cmd: string[], { env, timeout_ms, fixture }: Options) {
  type Start<T> = (cmd: string[], options: RunOptions, before?: Tree) => T;
  if (fixture === undefined) return <T>(start: Start<T>): T => start(cmd, { env, timeout_ms });
  const before = readTree(fixture);
  for (const [path, { kind }] of before) {
    // A write through a link could change a real file.
    if (kind === "link" || kind === "other") throw new UsageError(`fixture ${fixture}: ${path} is a link or a special file, which cannot be copied safely`);
  }
  const placed = cmd.map((word, i) => place(word, i === 0, fixture));
  return <T>(start: Start<T>): T => {
    const cwd = mkdtempSync(join(tmpdir(), "bloodify-files-"));
    try {
      for (const [path, { kind, data, mode }] of before) {
        if (kind === "folder") mkdirSync(join(cwd, path));
        else writeFileSync(join(cwd, path), data, { mode });
      }
      // Some programs trust PWD, which would still name the real folder.
      return start(placed, { env: { ...env, PWD: cwd }, timeout_ms, cwd }, before);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  };
}

/** The same file for a program that starts in the copy, as in `node slug.mjs`. A file in the fixture goes first. */
function place(word: string, isProgram: boolean, fixture: string): string {
  if (isAbsolute(word) || (isProgram && !word.includes("/")) || existsSync(join(fixture, word))) return word;
  return statSync(word, { throwIfNoEntry: false })?.isFile() ? resolve(word) : word;
}

function readTree(root: string): Tree {
  const tree: Tree = new Map();
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder === "" ? root : join(root, folder), { withFileTypes: true, encoding: "buffer" })) {
      const path = join(folder, text(entry.name));
      const full = join(root, path);
      const kind = entry.isFile() ? "file" : entry.isDirectory() ? "folder" : entry.isSymbolicLink() ? "link" : "other";
      const data = kind === "file" ? readFileSync(full) : Buffer.from(kind === "link" ? text(readlinkSync(full, { encoding: "buffer" })) : "");
      tree.set(path, { kind, data, mode: kind === "file" ? statSync(full).mode & 0o777 : 0 });
      if (kind === "folder") walk(path);
    }
  };
  walk("");
  return tree;
}

function text(name: Buffer): string {
  if (!isUtf8(name)) throw new UsageError("a name is not UTF-8");
  return name.toString();
}

/** What `after` has that `before` did not, in the order of the paths' bytes. */
function changes(before: Tree, after: Tree): Change[] {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return paths.flatMap((path): Change[] => {
    const [old, now] = [before.get(path), after.get(path)];
    if (now === undefined) return [{ path, kind: "gone" }];
    if (old?.kind === now.kind && old.data.equals(now.data)) return [];
    return [now.kind === "file" || now.kind === "link" ? { path, kind: now.kind, data: encode(now.data) } : { path, kind: now.kind }];
  });
}
