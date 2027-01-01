// Port one function of a Node app to Blood. Copy this file into the app. It needs Node 22.18 or newer.
// How to use it: https://github.com/gridatek/bloodify/blob/v0.2.0/docs/porting-a-function.md
import { hash } from "node:crypto";
import { closeSync, existsSync, ftruncateSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { types } from "node:util";

/** Set while this process runs the original for Bloodify. Global, so that a second copy of this file sees it too. */
const ORIGINAL = Symbol.for("bloodify.original");

const ERRORS = new Map(
  [Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError].map((type) => [type.name, type]),
);

/** A value that JSON would change or lose. Its message never holds the value. */
class Refused extends TypeError {}

/**
 * Save every call of `original` in the trace file named by BLOODIFY_RECORD. Without that variable, return `original`.
 * Whatever goes wrong here goes to stderr, never into the app's own call.
 *
 * @template {(...args: any[]) => any} F
 * @param {F} original
 * @param {string | URL} file The file that `original` comes from. It must not be the one that exports the port later.
 * @param {string} name The name of `original` in that file's exports, or "default".
 * @returns {F}
 */
export function record(original, file, name) {
  const trace = process.env.BLOODIFY_RECORD;
  if (!trace || globalThis[ORIGINAL]) return original;
  try {
    if (!import.meta.filename) throw new Error("bloodify.mjs is bundled. Run the app without bundling to record");
    const source = toPath(file);
    if (!existsSync(source)) throw new Error(`there is no file ${source}`);
    const cmd = ["node", relative("", import.meta.filename), "original", relative("", source), name];
    return recorder(original, cmd, resolve(trace));
  } catch (error) {
    warn(`${name} is not recorded: ${error.message}`);
    return original;
  }
}

/**
 * Load a port that was built with `--target wasm32-wasip1`. Calling the function runs the port once, without a promise.
 * It throws a TypeError, before the port runs, for the same arguments that `record` refuses.
 *
 * @template {(...args: any[]) => any} F
 * @param {string | URL} file
 * @returns {F}
 */
export function load(file) {
  const name = basename(toPath(file));
  const module = new WebAssembly.Module(readFileSync(file));
  return (...args) => {
    // Otherwise `gate` would compare the port with itself. This exits, because an error could be caught.
    if (globalThis[ORIGINAL]) stop("the original calls a port. Keep the original in its own file");
    let stdin;
    try {
      stdin = listOf(args);
    } catch (error) {
      throw error instanceof Refused ? new TypeError(`${name} was not called: ${error.message}`) : error;
    }
    const { exit, stdout, stderr } = runWasm(module, stdin);
    if (exit === 0) {
      const result = parse(stdout);
      if (result === undefined) throw new Error(`${name} wrote a result that is not JSON`);
      return result;
    }
    if (exit === 1) {
      const thrown = parse(stderr);
      const type = ERRORS.get(thrown?.name);
      if (type) throw new type(thrown.message);
    }
    throw Object.assign(new Error(`${name} exited with ${exit}${stderr && `: ${stderr.trim()}`}`), { exit });
  };
}

/** `original`, with its name and properties, that also saves each call. */
function recorder(original, cmd, trace) {
  const code = Function.prototype.toString.call(original);
  const usesThis = /\b(this|super)\b|\[native code\]/.test(code);
  const calls = new Map(); // from a hash of the arguments to one of the result, to keep memory small
  const refused = new Set();
  let count = 0;
  let fd;
  let off = false;

  const append = (call, line) => {
    if (off) return;
    const text = JSON.stringify(line) + "\n";
    try {
      if (fd === undefined) {
        // Fails when the file exists, so that two processes never write to one trace.
        fd = openSync(trace, "ax", 0o600);
        const header = { type: "header", v: 1, kind: "cli", cmd, env: {}, timeout_ms: 10000 };
        writeFileSync(fd, JSON.stringify(header) + "\n" + text);
        warn(`saving real arguments and results in ${trace}, which may include private data`);
      } else writeFileSync(fd, text);
    } catch (error) {
      off = true;
      if (error.code === "EEXIST") {
        warn(`this process records nothing, because ${trace} exists. A trace holds one function in one process. Delete it or name another file`);
        return;
      }
      warn(`stopped recording, because writing ${trace} failed (${error.code})`);
      if (fd === undefined) return;
      // The trace would look complete, so make it unusable. Emptying it also frees the space for this line.
      ftruncateSync(fd, 0);
      const why = `writing the trace failed (${error.code}), so all calls were removed`;
      writeFileSync(fd, JSON.stringify({ type: "refused", call, why }) + "\n");
      closeSync(fd);
    }
  };

  const refuse = (call, error) => {
    const why = error instanceof Refused ? error.message : "a value is nested too deeply or cannot be read";
    if (refused.has(why)) return; // one line for each reason is enough
    refused.add(why);
    append(call, { type: "refused", call, why });
    if (!off) warn(`call ${call} was refused, so this trace is not usable: ${why}`);
  };

  /** Nothing that happens in `work` may reach the app. */
  const quietly = (call, work) => {
    if (off) return;
    try {
      return work();
    } catch (error) {
      try {
        refuse(call, error);
      } catch {
        off = true;
      }
    }
  };

  const wrapped = new Proxy(original, {
    apply(_, self, args) {
      const call = ++count;
      const stdin = quietly(call, () => {
        if (self !== undefined && usesThis) {
          throw new Refused("it was called on an object, and its code mentions `this`. Take it out of the object first");
        }
        return listOf(args);
      });
      const end = outcome(() => Reflect.apply(original, self, args));
      if (stdin !== undefined) {
        quietly(call, () => {
          if (!still(stdin, args)) throw new Refused("the function changed its arguments");
          const out = toOut(end);
          const [key, result] = [hash("sha256", stdin), hash("sha256", JSON.stringify(out))];
          const before = calls.get(key);
          if (before === result) return;
          if (before !== undefined) throw new Refused("an earlier call with the same arguments had a different result");
          calls.set(key, result);
          append(call, { type: "case", id: `c${call}`, args: [], stdin, out });
        });
      }
      if (end.threw) throw end.value;
      return end.value;
    },
    construct(_, args, target) {
      quietly(++count, () => {
        throw new Refused("it was called with `new`");
      });
      return Reflect.construct(original, args, target === wrapped ? original : target);
    },
  });
  return wrapped;
}

function outcome(run) {
  try {
    return { threw: false, value: run() };
  } catch (value) {
    return { threw: true, value };
  }
}

/** What a trace case holds in `out`. */
function toOut({ threw, value }) {
  if (!threw) return { exit: 0, stdout: toJson(value, "the result"), stderr: "" };
  if (!types.isNativeError(value)) throw new Refused("it threw something that is not an Error");
  const name = [...ERRORS.keys()].find((key) => Object.getPrototypeOf(value) === ERRORS.get(key).prototype);
  if (name === undefined) throw new Refused("it threw an error of a class that is not built in");
  if (Reflect.ownKeys(value).some((key) => key !== "stack" && key !== "message")) {
    throw new Refused("it threw an error with more than a message, such as a code or a cause");
  }
  const message = Object.getOwnPropertyDescriptor(value, "message")?.value ?? "";
  if (typeof message !== "string") throw new Refused("it threw an error whose message is not text");
  return { exit: 1, stdout: "", stderr: `{"name":"${name}","message":${toJson(message, "the error message")}}\n` };
}

const listOf = (args) => `[${args.map((arg, i) => toJson(arg, `argument ${i + 1}`)).join()}]`;

function still(stdin, args) {
  try {
    return listOf(args) === stdin;
  } catch {
    return false;
  }
}

/** `JSON.stringify`, but it refuses what that would change, leave out or compute. */
function toJson(value, what, parents = []) {
  const no = (found) => {
    throw new Refused(`${what} ${parents.length > 0 ? "contains" : "is"} ${found}`);
  };
  switch (typeof value) {
    case "boolean":
      return String(value);
    case "string":
      return value.isWellFormed() ? JSON.stringify(value) : no("text with half of a Unicode pair");
    case "number":
      if (Object.is(value, -0)) no("-0");
      return Number.isFinite(value) ? String(value) : no(String(value));
    case "object":
      break;
    default:
      no(value === undefined ? "undefined" : `a ${typeof value}`);
  }
  if (value === null) return "null";
  if (types.isProxy(value)) no("a Proxy");
  if (parents.includes(value)) no("a circular object");
  const isList = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== (isList ? Array : Object).prototype) {
    const name = prototype && Object.getOwnPropertyDescriptor(prototype, "constructor")?.value?.name;
    no(typeof name === "string" && name ? `a ${name}` : "an object without a usual class");
  }

  const inside = [...parents, value];
  const fields = [];
  for (const key of Reflect.ownKeys(value)) {
    if (isList && key === "length") continue;
    // Read without running a getter.
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key === "symbol") no("an object with a symbol key");
    if (!("value" in field)) no("an object with a getter or setter");
    if (!field.enumerable) no("an object with a hidden field");
    if (key === "toJSON" && typeof field.value === "function") no("an object with toJSON");
    if (isList && key !== String(fields.length)) no("a list with a hole or a named field");
    const json = toJson(field.value, what, inside);
    fields.push(isList ? json : `${toJson(key, what, inside)}:${json}`);
  }
  if (isList && fields.length !== value.length) no("a list with a hole or a named field");
  return isList ? `[${fields.join()}]` : `{${fields.join()}}`;
}

/** Run a WASI program once. All that it can reach is stdin, stdout, stderr and exit. One that needs more does not load. */
function runWasm(module, input) {
  const stdin = Buffer.from(input);
  const streams = { 1: [], 2: [] };
  let read = 0;
  let memory;

  // Calls `use` on each buffer of a WASI list, and stores the total that it returns.
  const each = (list, count, total, use) => {
    const view = new DataView(memory.buffer);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const at = view.getUint32(list + 8 * i, true);
      sum += use(new Uint8Array(memory.buffer, at, view.getUint32(list + 8 * i + 4, true)));
    }
    view.setUint32(total, sum, true);
    return 0;
  };
  const wasi = {
    fd_read: (_fd, list, count, total) =>
      each(list, count, total, (to) => {
        const part = stdin.subarray(read, read + to.length);
        to.set(part);
        read += part.length;
        return part.length;
      }),
    fd_write: (fd, list, count, total) =>
      each(list, count, total, (from) => streams[fd].push(Buffer.from(from)) && from.length),
    proc_exit: (code) => {
      throw { exit: code };
    },
  };

  // A new instance each time, because one that trapped cannot be used again.
  const { exports } = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi });
  memory = exports.memory;
  let exit = 0;
  try {
    exports._start();
  } catch (error) {
    if (error.exit === undefined) throw error; // such as a RangeError when the stack is full
    exit = error.exit;
  }
  const text = (fd) => Buffer.concat(streams[fd]).toString();
  return { exit, stdout: text(1), stderr: text(2) };
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const toPath = (file) => (file instanceof URL || String(file).startsWith("file:") ? fileURLToPath(file) : resolve(file));

function warn(message) {
  try {
    console.error(`bloodify: ${message}`);
  } catch {
    // The app may have replaced or closed it.
  }
}

/** Every Bloodify command refuses exit 101, so this can never pass as something the function did. */
function stop(message) {
  writeFileSync(2, `bloodify: ${message}\n`);
  process.exit(101);
}

/** `node bloodify.mjs original FILE NAME` and `node bloodify.mjs port FILE.wasm` run one call: stdin to stdout. */
async function main([kind, file, name]) {
  let run;
  if (kind === "port") run = load(file);
  else {
    globalThis[ORIGINAL] = true;
    const module = await import(pathToFileURL(file).href);
    // Some CommonJS exports are only on `default`.
    run = [module[name], module.default?.[name]].find((found) => typeof found === "function");
    if (!run) stop(`${file} exports no function ${name}`);
  }
  const args = parse(readFileSync(0, "utf8"));
  if (!Array.isArray(args)) stop("stdin must be the arguments as a JSON list");
  const given = listOf(args);
  const end = outcome(() => run(...args));
  if (!still(given, args)) throw new Refused("the function changed its arguments");
  if (end.threw && kind === "port" && end.value?.exit !== undefined) stop(end.value.message);
  const out = toOut(end);
  // Exits even when the original's file left a timer or a connection open.
  process.stdout.write(out.stdout, () => process.stderr.write(out.stderr, () => process.exit(out.exit)));
}

// An app that is bundled into one file holds this code too, so look at the arguments as well.
const [, started, ...words] = process.argv;
if (["original", "port"].includes(words[0]) && existsSync(started) && realpathSync(started) === import.meta.filename) {
  main(words).catch((error) => stop(error instanceof Refused ? error.message : `cannot run ${words[1]}: ${error.message}`));
}
