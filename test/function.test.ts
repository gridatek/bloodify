import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { BIN, ENTRY } from "./bloodify.ts";

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;
const root = join(import.meta.dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));

/** An app in a folder of its own, with its copy of bloodify.mjs. */
function app(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmp, "app-"));
  cpSync(join(root, "templates/function/bloodify.mjs"), join(dir, "bloodify.mjs"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

function run(cwd: string, cmd: string, args: string[], env = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}
const node = (cwd: string, file: string, env = {}) => run(cwd, "node", [file], env);
const bloodify = (cwd: string, ...args: string[]) => run(cwd, BIN, [...ENTRY, ...args]);
const RECORD = { BLOODIFY_RECORD: "t.jsonl" };
const lines = (dir: string) => readFileSync(join(dir, "t.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));

/** An app that wraps `f`, given as the code of original.mjs, and runs `calls`. */
const wrapped = (original: string, calls: string) =>
  app({
    "original.mjs": original,
    "app.mjs": `import { f as original } from "./original.mjs";
      import { record } from "./bloodify.mjs";
      const f = record(original, new URL("original.mjs", import.meta.url), "f");
      ${calls}`,
  });

describe("record", () => {
  test("changes nothing and writes nothing unless BLOODIFY_RECORD is set", () => {
    const dir = wrapped("export const f = (x) => x;", "console.log(f === original, f(undefined))");
    assert.deepEqual(node(dir, "app.mjs"), { exit: 0, stdout: "true undefined\n", stderr: "" });
    assert.ok(!existsSync(join(dir, "t.jsonl")));
  });

  test("writes a trace that the original reproduces, each different call once", () => {
    const dir = wrapped(
      `export function f(x) { if (x === null) throw new RangeError("no é"); return { z: x, 1: [1e21, 0.1, 5] }; }
       f.version = 2;`,
      `f("a"); f("a"); try { f(null) } catch (e) { console.log(e instanceof RangeError) } try { f(null) } catch {}
       f({ b: [true], a: {} }); console.log(f.version, f.name, f.length)`,
    );
    const r = node(dir, "app.mjs", RECORD);
    assert.equal(r.stdout, "true\n2 f 1\n");
    assert.match(r.stderr, /^bloodify: saving real arguments and results in .*t\.jsonl, which may include private data\n$/);
    assert.equal(statSync(join(dir, "t.jsonl")).mode & 0o777, 0o600);
    const [header, ...cases] = lines(dir);
    assert.deepEqual(header.cmd, ["node", "bloodify.mjs", "original", "original.mjs", "f"]);
    assert.deepEqual(cases.map((c) => [c.id, c.stdin, c.out]), [
      ["c1", '["a"]', { exit: 0, stdout: '{"1":[1e+21,0.1,5],"z":"a"}', stderr: "" }],
      ["c3", "[null]", { exit: 1, stdout: "", stderr: '{"name":"RangeError","message":"no é"}\n' }],
      ["c5", '[{"b":[true],"a":{}}]', { exit: 0, stdout: '{"1":[1e+21,0.1,5],"z":{"b":[true],"a":{}}}', stderr: "" }],
    ]);
    const replayed = bloodify(dir, "replay", "t.jsonl", "--", ...header.cmd);
    assert.equal(replayed.exit, 0, replayed.stdout + replayed.stderr);
  });

  test("keeps a key named __proto__ as data", () => {
    const dir = wrapped(
      "export const f = (x) => Object.keys(x).concat(Object.getPrototypeOf(x) === Object.prototype);",
      `f(JSON.parse('{"__proto__":{"a":1},"b":2}'))`,
    );
    node(dir, "app.mjs", RECORD);
    const [header, recorded] = lines(dir);
    assert.equal(recorded.stdin, '[{"__proto__":{"a":1},"b":2}]');
    assert.equal(recorded.out.stdout, '["__proto__","b",true]');
    assert.equal(bloodify(dir, "replay", "t.jsonl", "--", ...header.cmd).exit, 0);
  });

  test("refuses what JSON would change, says why without the value, and leaves the call alone", () => {
    // [why, the function, its arguments]
    const refusals: [string, string, string?][] = [
      ["the result is a Promise", "async () => 1"],
      ["argument 2 is a function", "(a, b) => 1", "1, () => 2"],
      ["argument 1 is a Secret", "() => 1", "new (class Secret { x = 1 })()"],
      ["argument 1 is a Date", "() => 1", "new Date(0)"],
      ["argument 1 is a Map", "() => 1", "new Map()"],
      ["argument 1 is a Buffer", "() => 1", "Buffer.from('secret')"],
      ["argument 1 is a bigint", "() => 1", "1n"],
      ["argument 1 is a symbol", "() => 1", "Symbol('secret')"],
      ["argument 1 is undefined", "() => 1", "undefined"],
      ["argument 1 contains undefined", "() => 1", "{ secret: [undefined] }"],
      ["the result is undefined", "() => {}"],
      ["the result contains NaN", "() => [NaN]"],
      ["the result is Infinity", "() => Infinity"],
      ["the result is -0", "() => -0"],
      ["argument 1 is a list with a hole or a named field", "() => 1", "[, 1]"],
      ["argument 1 is a list with a hole or a named field", "() => 1", "[1, ,]"],
      ["argument 1 is a list with a hole or a named field", "() => 1", "Object.assign([1], { secret: 1 })"],
      ["argument 1 contains a circular object", "() => 1", "(() => { const x = {}; x.x = x; return x; })()"],
      ["argument 1 is text with half of a Unicode pair", "() => 1", "'secret\\ud800'"],
      ["argument 1 is an object without a usual class", "() => 1", "Object.create(null)"],
      ["argument 1 is an object with a getter or setter", "() => 1", "{ get secret() { throw 1 } }"],
      ["argument 1 is an object with a symbol key", "() => 1", "{ [Symbol('secret')]: 1 }"],
      ["argument 1 is an object with a hidden field", "() => 1", "Object.defineProperty({}, 'secret', { value: 1 })"],
      ["argument 1 is an object with toJSON", "() => 1", "{ toJSON() { return 'secret' } }"],
      ["argument 1 is a Proxy", "() => 1", "new Proxy({}, {})"],
      ["the function changed its arguments", "(x) => x.pop()", "[1, 2]"],
      ["it threw something that is not an Error", "() => { throw 'secret' }"],
      ["it threw an error of a class that is not built in", "(() => { class Secret extends Error {} return () => { throw new Secret('secret'); }; })()"],
      ["it threw an error with more than a message, such as a code or a cause", "() => { throw Object.assign(new Error('secret'), { code: 1 }) }"],
      ["it threw an error with more than a message, such as a code or a cause", "() => { throw new Error('secret', { cause: 1 }) }"],
      ["a value is nested too deeply or cannot be read", "() => 1", "(() => { let x = []; for (let i = 0; i < 1e5; i++) x = [x]; return x; })()"],
    ];
    const dir = app({
      "app.mjs": `import { record } from "./bloodify.mjs";
        import { readFileSync, rmSync } from "node:fs";
        import { isDeepStrictEqual } from "node:util";
        // Two promises are never equal, so compare what they give.
        const outcome = async (f, args) => {
          try { const value = f(...args); return value instanceof Promise ? { promise: await value } : { value }; }
          catch (error) { return { error }; }
        };
        console.error = (text) => console.log(text.replace(/ in .*t.jsonl/, ""));
        ${refusals
          .map(
            ([, f, args = ""]) => `{
          const original = ${f}, args = () => [${args}];
          const wrapped = record(original, import.meta.filename, "f");
          console.log(isDeepStrictEqual(await outcome(wrapped, args()), await outcome(original, args())));
          console.log(readFileSync("t.jsonl", "utf8").split("\\n")[1]);
          rmSync("t.jsonl");
        }`,
          )
          .join("\n")}`,
    });
    const r = node(dir, "app.mjs", RECORD);
    assert.equal(r.exit, 0, r.stderr);
    assert.doesNotMatch(r.stdout.replaceAll("a Secret", ""), /secret/i);
    const got = r.stdout.trim().split("\n");
    for (const [i, [why]] of refusals.entries()) {
      assert.deepEqual(got.slice(i * 4, i * 4 + 4), [
        "bloodify: saving real arguments and results, which may include private data",
        `bloodify: call 1 was refused, so this trace is not usable: ${why}`,
        "true",
        JSON.stringify({ type: "refused", call: 1, why }),
      ], refusals[i]!.join(" "));
    }
  });

  test("refuses `new`, and `this` when there is one", () => {
    const dir = wrapped(
      "export function f(x) { if (new.target) this.x = x; else return this === undefined ? x : x + this.y; }",
      `const made = new f(1); const on = { f, y: 1 };
       console.log(made instanceof original, made.x, on.f(1), f(1))`,
    );
    const r = node(dir, "app.mjs", RECORD);
    assert.equal(r.stdout, "true 1 2 1\n");
    assert.deepEqual(lines(dir).slice(1).map((l) => l.why ?? l.stdin), [
      "it was called with `new`",
      "it was called on an object, and its code mentions `this`. Take it out of the object first",
      "[1]",
    ]);
  });

  test("a different result for the same arguments makes the trace unusable, and the message names the call", () => {
    const dir = wrapped("let n = 0; export const f = (x) => x + n++;", "f('secret'); f('other'); f('secret'); f('secret')");
    node(dir, "app.mjs", RECORD);
    mkdirSync(join(dir, "port"));
    writeFileSync(join(dir, "port/package.blood"), "");
    writeFileSync(join(dir, "held.jsonl"), '{"args":[]}\n');
    for (const args of [["check"], ["gate", "--held-out", "held.jsonl"]]) {
      const r = bloodify(dir, args[0]!, "t.jsonl", "--port", "port", ...args.slice(1));
      assert.equal(r.exit, 2);
      assert.equal(
        r.stderr.slice(r.stderr.indexOf("bloodify: ")),
        "bloodify: t.jsonl: some calls were refused while recording\n" +
          "call 3: an earlier call with the same arguments had a different result\n" +
          "To fix this, change the function or those calls, delete this trace and record again\n",
      );
      assert.doesNotMatch(r.stdout + r.stderr, /secret/);
    }
  });

  test("state that the first calls do not show is caught by running the original again", () => {
    const dir = wrapped("let n = 0; export const f = (x) => x + n++;", "f('a'); f('b')");
    node(dir, "app.mjs", RECORD);
    const r = bloodify(dir, "replay", "t.jsonl", "--", ...lines(dir)[0].cmd);
    assert.equal(r.exit, 1);
    assert.match(r.stdout, /ok {3}c1\nFAIL c2\n/);
  });

  test("after a restart, the trace stays as it was and the app works", () => {
    const dir = wrapped("export const f = (x) => x;", "console.log(f(process.env.X), f(2))");
    node(dir, "app.mjs", { ...RECORD, X: "first" });
    const first = readFileSync(join(dir, "t.jsonl"), "utf8");
    const r = node(dir, "app.mjs", { ...RECORD, X: "second" });
    assert.equal(r.stdout, "second 2\n");
    assert.match(r.stderr, /^bloodify: this process records nothing, because .*t\.jsonl exists\. .*\n$/);
    assert.equal(readFileSync(join(dir, "t.jsonl"), "utf8"), first);
  });

  test("of several processes at once, one records all of its calls and the others say that they record nothing", async () => {
    const dir = wrapped("export const f = (x, i) => i;", "for (let i = 0; i < 300; i++) f(process.pid, i)");
    const runs = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const child = spawn("node", ["app.mjs"], { cwd: dir, env: { ...process.env, ...RECORD } });
        let stderr = "";
        child.stderr.on("data", (data) => (stderr += data));
        const [exit] = await once(child, "close");
        return { exit, stderr };
      }),
    );
    assert.deepEqual(runs.map((r) => r.exit), [0, 0, 0, 0]);
    assert.equal(runs.filter((r) => r.stderr.includes("records nothing")).length, 3);
    const cases = lines(dir).slice(1);
    assert.equal(cases.length, 300);
    assert.equal(new Set(cases.map((c) => JSON.parse(c.stdin)[0])).size, 1);
  });

  test("a trace whose last line was cut off is refused", () => {
    const dir = wrapped("export const f = (x) => x;", "f(1); f(2); process.kill(process.pid, 'SIGKILL')");
    node(dir, "app.mjs", RECORD);
    assert.equal(lines(dir).length, 3, "a killed app keeps the calls that it saved");
    truncateSync(join(dir, "t.jsonl"), statSync(join(dir, "t.jsonl")).size - 9);
    const r = bloodify(dir, "replay", "t.jsonl", "--", "cat");
    assert.equal(r.exit, 2);
    assert.match(r.stderr, /t\.jsonl:3: not valid JSON/);
  });

  test("a file that cannot be written, or a wrong source file, never reaches the app", () => {
    const dir = wrapped("export const f = (x) => x;", "console.log(f(1), f(2))");
    const missing = node(dir, "app.mjs", { BLOODIFY_RECORD: "missing/t.jsonl" });
    assert.equal(missing.stdout, "1 2\n");
    assert.match(missing.stderr, /^bloodify: stopped recording, because writing .* failed \(ENOENT\)\n$/);

    rmSync(join(dir, "original.mjs"));
    writeFileSync(join(dir, "app.mjs"), `import { record } from "./bloodify.mjs"; console.log(record((x) => x, "original.mjs", "f")(1))`);
    const wrong = node(dir, "app.mjs", RECORD);
    assert.equal(wrong.stdout, "1\n");
    assert.match(wrong.stderr, /^bloodify: f is not recorded: there is no file .*original\.mjs\n$/);
  });

  test("a disk that fills up never reaches the app, and the trace cannot pass", () => {
    for (const recovers of [true, false]) {
      const dir = wrapped("export const f = (x) => x;", "console.log(f(1), f(2), f(3), f(4))");
      writeFileSync(
        join(dir, "full.cjs"),
        `const fs = require("node:fs"), write = fs.writeFileSync;
         let calls = 0;
         fs.writeFileSync = (fd, text) => {
           calls++;
           if (calls === 1 || (${recovers} && calls > 2)) return write(fd, text);
           write(fd, text.slice(0, 9));
           throw Object.assign(new Error("full"), { code: "ENOSPC" });
         };
         require("node:module").syncBuiltinESMExports();`,
      );
      const r = run(dir, "node", ["--require", "./full.cjs", "app.mjs"], RECORD);
      assert.equal(r.stdout, "1 2 3 4\n");
      assert.match(r.stderr, /stopped recording, because writing .* failed \(ENOSPC\)\n$/);
      const replayed = bloodify(dir, "replay", "t.jsonl", "--", "cat");
      assert.equal(replayed.exit, 2);
      assert.match(
        replayed.stderr,
        recovers ? /\ncall 2: writing the trace failed \(ENOSPC\), so all calls were removed\n/ : /t\.jsonl:1: not valid JSON/,
      );
    }
  });

  test("works in a TypeScript app", () => {
    const trace = join(tmp, "typescript.jsonl");
    const r = node(join(root, "test/typescript-app"), "app.ts", { BLOODIFY_RECORD: trace });
    assert.equal(r.exit, 0, r.stderr);
    assert.equal(r.stdout, "hi hi\n");
    const { cmd } = JSON.parse(readFileSync(trace, "utf8").split("\n")[0]!);
    const replayed = bloodify(join(root, "test/typescript-app"), "replay", trace, "--", ...cmd);
    assert.equal(replayed.exit, 0, replayed.stdout + replayed.stderr);
  });
});

describe("the original's command", () => {
  const call = (dir: string, stdin: string, ...args: string[]) =>
    spawnSync("node", ["bloodify.mjs", "original", ...args], { cwd: dir, input: stdin, encoding: "utf8" });

  test("finds CommonJS exports, and ends even when the file leaves a timer open", () => {
    const dir = app({
      "named.cjs": "setInterval(() => {}, 1000); const all = { f: (x) => [x] }; module.exports = all;",
      "default.cjs": "module.exports = (x) => [x];",
    });
    const big = JSON.stringify(["é".repeat(300_000)]);
    for (const args of [["named.cjs", "f"], ["default.cjs", "default"]]) {
      const r = call(dir, big, ...args);
      assert.deepEqual([r.status, r.stdout === big, r.stderr], [0, true, ""], args.join(" "));
    }
  });

  test("exits 101, which no command accepts, for anything that is not a result", () => {
    const dir = app({ "original.mjs": "export const f = (x) => x?.pop ? x.pop() : undefined;" });
    for (const [stdin, name, message] of [
      ["", "f", "stdin must be the arguments as a JSON list"],
      ["{}", "f", "stdin must be the arguments as a JSON list"],
      ["[1]", "f", "the result is undefined"],
      ["[-0]", "f", "argument 1 is -0"],
      ["[[1]]", "f", "the function changed its arguments"],
      ["[1]", "g", "original.mjs exports no function g"],
    ] as const) {
      const r = call(dir, stdin, "original.mjs", name);
      assert.deepEqual([r.status, r.stdout, r.stderr], [101, "", `bloodify: ${message}\n`]);
    }
    assert.match(call(dir, "[]", "missing.mjs", "f").stderr, /^bloodify: cannot run missing\.mjs: /);
  });
});

describe("a CommonJS app, from recording to the port", { skip: noBlood }, () => {
  let dir: string;
  const ORIGINAL = `exports.repeat = (word, times = 1) => {
    if (typeof word !== "string") throw new TypeError("word must be text");
    if (times < 0) throw new RangeError("times must not be negative");
    return Array(times).fill(word).join(" ");
  };`;
  const load = `const { load } = require("./bloodify.mjs"); exports.repeat = load(require.resolve("./repeat.wasm"));`;
  const gate = (trace = "t.jsonl") => bloodify(dir, "gate", trace, "--port", "port", "--held-out", "held.jsonl");

  function build() {
    const r = run(join(dir, "port"), "blood", ["build", "port.main", "--target", "wasm32-wasip1", "-o", "../repeat.wasm"]);
    assert.equal(r.exit, 0, r.stdout + r.stderr);
  }

  before(() => {
    dir = app({
      "original.cjs": ORIGINAL,
      "repeat.cjs": `const { record } = require("./bloodify.mjs");
        exports.repeat = record(require("./original.cjs").repeat, require.resolve("./original.cjs"), "repeat");`,
      "app.cjs": `const lib = require("./repeat.cjs");
        const show = (...args) => { try { console.log(lib.repeat(...args)); } catch (e) { console.log(e.constructor === globalThis[e.name], e.message); } };
        show("é", 2); show("hi", 0); show("hi"); show("hi", -1); show(5);`,
      "held.jsonl": '{"args":[],"stdin":"[\\"ab\\",4]"}\n',
    });
    cpSync(join(root, "templates/function/port"), join(dir, "port"), { recursive: true });
  });

  test("the port stands in for the original, and gate still compares it with the original", () => {
    const before = node(dir, "app.cjs", RECORD);
    assert.equal(before.exit, 0, before.stderr);
    assert.equal(lines(dir).length, 6);
    const passed = gate();
    assert.equal(passed.exit, 0, passed.stdout + passed.stderr);

    build();
    writeFileSync(join(dir, "repeat.cjs"), load);
    assert.deepEqual(node(dir, "app.cjs"), { exit: 0, stdout: before.stdout, stderr: "" });
    const wasm = bloodify(dir, "replay", "t.jsonl", "--", "node", "bloodify.mjs", "port", "repeat.wasm");
    assert.equal(wasm.exit, 0, wasm.stdout + wasm.stderr);
    assert.equal(gate().exit, 0);

    // A trace that reaches the function through the app would compare the port with itself.
    for (const [name, code] of [
      ["repeat.cjs", load],
      ["around.cjs", `const { repeat } = require("./repeat.cjs"); exports.repeat = (...x) => { try { return repeat(...x) } catch (e) { throw e } };`],
    ] as const) {
      writeFileSync(join(dir, name), code);
      const text = readFileSync(join(dir, "t.jsonl"), "utf8");
      writeFileSync(join(dir, "self.jsonl"), text.replace('"original.cjs"', () => JSON.stringify(name)));
      const self = gate("self.jsonl");
      assert.equal(self.exit, 2, self.stdout + self.stderr);
      assert.match(self.stderr, /the original calls a port/);
    }

    // Now a wrong port, in the app too.
    const source = join(dir, "port/main.blood");
    const code = readFileSync(source, "utf8");
    const wrong = code.replace("if i > 0 {", 'if i > 0 && word != "é" {');
    assert.notEqual(wrong, code);
    writeFileSync(source, wrong);
    writeFileSync(join(dir, "port/main_tests.blood"), 'namespace port\n\ntest "one" { assert repeat("hi", 1)? == "hi" }\n');
    build();
    assert.notEqual(node(dir, "app.cjs").stdout, before.stdout);
    const failed = gate();
    assert.equal(failed.exit, 1, failed.stdout + failed.stderr);
    assert.match(failed.stdout, /FAIL replay of 5 cases: FAIL c1/);
    assert.equal(bloodify(dir, "replay", "t.jsonl", "--", "node", "bloodify.mjs", "port", "repeat.wasm").exit, 1);
  });

  test("the port refuses what record refuses, before it runs, and a crash is an error", () => {
    writeFileSync(
      join(dir, "calls.cjs"),
      `const { load } = require("./bloodify.mjs"); const f = load(require("node:url").pathToFileURL("repeat.wasm"));
       for (const args of [["a", NaN], [undefined], ["a", { x: -0 }], ["a", 1.5]]) {
         try { f(...args); console.log("no error"); } catch (e) { console.log(e.name, e.message); }
       }`,
    );
    const r = node(dir, "calls.cjs");
    assert.equal(
      r.stdout,
      "TypeError repeat.wasm was not called: argument 2 is NaN\n" +
        "TypeError repeat.wasm was not called: argument 1 is undefined\n" +
        "TypeError repeat.wasm was not called: argument 2 contains -0\n" +
        "Error repeat.wasm exited with 1\n",
    );
  });
});

describe("the starter port", { skip: noBlood }, () => {
  test("passes its tests, with and without number.blood", () => {
    const dir = join(tmp, "starter");
    cpSync(join(root, "templates/function/port"), dir, { recursive: true });
    const blood = () => run(dir, "blood", ["test"], { BLOOD_NO_VERDICT_CACHE: "1" });
    assert.match(blood().stdout, /passed=4 failed=0 skipped=0/);
    rmSync(join(dir, "number.blood"));
    assert.match(blood().stdout, /passed=3 failed=0 skipped=0/);
  });
});

describe("the vary example", { skip: noBlood }, () => {
  test("its server records calls, its port passes check, and the server works the same with the port", async () => {
    // A copy, because the last step changes append.mjs.
    cpSync(join(root, "templates/function"), join(tmp, "vary/templates/function"), { recursive: true });
    cpSync(join(root, "examples/vary"), join(tmp, "vary/examples/vary"), { recursive: true });
    const dir = join(tmp, "vary/examples/vary");
    const serve = async (env = {}) => {
      const child = spawn("node", ["server.mjs"], { cwd: dir, env: { ...process.env, PORT: "0", ...env }, stdio: ["ignore", "pipe", "inherit"] });
      try {
        const [line] = await once(child.stdout, "data");
        const port = String(line).match(/\d+/)![0];
        const answers = [];
        for (const query of ["add=Accept", "have=Accept&add=accept, Origin", "have=A&add=b&add=a", "have=A&add=*", "have=A", "add=a:b"]) {
          const r = await fetch(`http://localhost:${port}/?${query}`);
          answers.push([r.status, r.headers.get("vary"), await r.text()]);
        }
        return answers;
      } finally {
        child.kill();
      }
    };
    const answers = await serve(RECORD);
    assert.deepEqual(answers.slice(1, 3), [[200, "Accept, Origin", ""], [200, "A, b", ""]]);
    assert.deepEqual(answers[5], [400, null, "TypeError: field argument contains an invalid header name\n"]);
    const checked = bloodify(dir, "check", "t.jsonl", "--port", "port");
    assert.equal(checked.exit, 0, checked.stdout + checked.stderr);

    const built = run(join(dir, "port"), "blood", ["build", "vary.main", "--target", "wasm32-wasip1", "-o", "../append.wasm"]);
    assert.equal(built.exit, 0, built.stdout + built.stderr);
    const wasm = bloodify(dir, "replay", "t.jsonl", "--", "node", "../../templates/function/bloodify.mjs", "port", "append.wasm");
    assert.equal(wasm.exit, 0, wasm.stdout + wasm.stderr);
    writeFileSync(
      join(dir, "append.mjs"),
      `import { load } from "../../templates/function/bloodify.mjs";
       export const append = load(new URL("append.wasm", import.meta.url));`,
    );
    assert.deepEqual(await serve(), answers);
  });
});
