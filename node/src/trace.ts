import { isUtf8 } from "node:buffer";

/** Text when the bytes are valid UTF-8, base64 otherwise. */
export type Stream = string | { b64: string };
/** `name` is for reports only. */
export type Input = { name?: string; args: string[]; stdin: Stream };
/** What a program did to one path in its copy of the fixture. `data` is a file's contents or where a link leads. */
export type Change = { path: string; kind: "file" | "folder" | "link" | "other" | "gone"; data?: Stream };
/** `files` is there when the trace has a fixture. */
export type Output = { exit: number; stdout: Stream; stderr: Stream; files?: Change[] };
export type Header = {
  type: "header";
  v: 1;
  kind: "cli";
  cmd: string[];
  env: Record<string, string>;
  timeout_ms: number;
  /** Folder that every case starts in a fresh copy of. */
  fixture?: string;
};
export type Case = { type: "case"; id: string } & Input & { out: Output };
/** What `templates/function/bloodify.mjs` writes for a call that a trace cannot hold. */
type Refused = { type: "refused"; call: number; why: string };
export type Trace = { header: Header; cases: Case[] };

/** Bad arguments, files or commands. The CLI prints the message and exits 2. */
export class UsageError extends Error {}

const REFUSED_ADVICE = "To fix this, change the function or those calls, delete this trace and record again";

export function encode(bytes: Buffer): Stream {
  return isUtf8(bytes) ? bytes.toString() : { b64: bytes.toString("base64") };
}

export function decode(stream: Stream): Buffer {
  return typeof stream === "string" ? Buffer.from(stream) : Buffer.from(stream.b64, "base64");
}

/** An input without `stdin` gets an empty one. A trace always has it. */
export function parseInputs(text: string, file: string): Input[] {
  const inputs = parseLines(text, file).map(({ at, value }) => {
    const input = isObject(value) ? { stdin: "", ...value } : value;
    expect(isInput(input), at, '{"args":[...],"stdin":...} and an optional "name":"..."');
    // A dropped key would look recorded when it never was.
    const extra = Object.keys(input).find((key) => !["name", "args", "stdin"].includes(key));
    if (extra !== undefined) throw new UsageError(`${at}: unknown key "${extra}"`);
    return input;
  });
  if (inputs.length === 0) throw new UsageError(`${file}: no cases`);
  return inputs;
}

export function parseTrace(text: string, file: string): Trace {
  const lines = parseLines(text, file);
  const refused = lines.map((line) => line.value).filter(isRefused);
  if (refused.length > 0) {
    const calls = refused.map(({ call, why }) => `call ${call}: ${why}`);
    throw new UsageError([`${file}: some calls were refused while recording`, ...calls, REFUSED_ADVICE].join("\n"));
  }
  const [first, ...rest] = lines;
  if (first === undefined) throw new UsageError(`${file}: empty trace`);
  const header = first.value;
  expect(isHeader(header), first.at, "a v1 cli trace header");
  const cases = rest.map(({ at, value }) => {
    expect(isCase(value), at, "a trace case");
    return value;
  });
  if (cases.length === 0) throw new UsageError(`${file}: no cases`);
  return { header, cases };
}

export function formatTrace({ header, cases }: Trace): string {
  return [header, ...cases].map((line) => JSON.stringify(line) + "\n").join("");
}

function parseLines(text: string, file: string): { at: string; value: unknown }[] {
  return text.split("\n").flatMap((line, i) => {
    if (line.trim() === "") return [];
    const at = `${file}:${i + 1}`;
    try {
      return [{ at, value: JSON.parse(line) as unknown }];
    } catch {
      throw new UsageError(`${at}: not valid JSON`);
    }
  });
}

function expect(ok: boolean, at: string, what: string): asserts ok {
  if (!ok) throw new UsageError(`${at}: expected ${what}`);
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

const isStrings = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((item) => typeof item === "string");

const isStream = (x: unknown): x is Stream =>
  typeof x === "string" ||
  (isObject(x) &&
    typeof x.b64 === "string" &&
    // Buffer.from skips bad base64 instead of failing.
    Buffer.from(x.b64, "base64").toString("base64") === x.b64);

const isInput = (x: unknown): x is Input => 
  isObject(x) && (x.name === undefined || typeof x.name === "string") && isStrings(x.args) && isStream(x.stdin);

const isHeader = (x: unknown): x is Header =>
  isObject(x) &&
  x.type === "header" &&
  x.v === 1 &&
  x.kind === "cli" &&
  isStrings(x.cmd) &&
  x.cmd.length > 0 &&
  isObject(x.env) &&
  isStrings(Object.values(x.env)) &&
  Number.isSafeInteger(x.timeout_ms) &&
  (x.timeout_ms as number) > 0 &&
  (x.fixture === undefined || typeof x.fixture === "string");

const isRefused = (x: unknown): x is Refused =>
  isObject(x) &&
  x.type === "refused" &&
  Number.isSafeInteger(x.call) &&
  (x.call as number) > 0 &&
  typeof x.why === "string";

const isChange = (x: unknown): x is Change =>
  isObject(x) &&
  typeof x.path === "string" &&
  (x.kind === "file" || x.kind === "link" ? isStream(x.data) : ["folder", "other", "gone"].includes(x.kind as string) && x.data === undefined);

const isCase = (x: unknown): x is Case =>
  isObject(x) &&
  x.type === "case" &&
  typeof x.id === "string" &&
  isObject(x.out) &&
  Number.isInteger(x.out.exit) &&
  isStream(x.out.stdout) &&
  isStream(x.out.stderr) &&
  (x.out.files === undefined || (Array.isArray(x.out.files) && x.out.files.every(isChange))) &&
  isInput(x);
