import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { AGAINST, ASYNC, CODE, INPUT } from "../node/src/analyze.ts";

// The Blood version must do exactly what the Node version does, down to the byte.
const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;
const cwd = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(cwd, { recursive: true }));

const NODE = [process.execPath, join(import.meta.dirname, "../node/src/cli.ts")];
const BLOOD = [join(cwd, "bloodify")];

function bloodify([bin = "", ...entry]: string[], args: string[], env = {}) {
  const r = spawnSync(bin, [...entry, ...args], { cwd, encoding: "latin1", env: { ...process.env, ...env } });
  // The folders that doctor and gate make have random names.
  const named = (text: string) => text.replace(/bloodify-(doctor|gate|manifest)-\w+/g, "bloodify-$1-X");
  return { exit: r.status, stdout: named(r.stdout), stderr: named(r.stderr) };
}

/** Run both versions, and return what both did. */
function same(args: string[], env = {}) {
  const expected = bloodify(NODE, args, env);
  assert.deepEqual(bloodify(BLOOD, args, env), expected, args.join(" "));
  return expected;
}

const write = (name: string, ...lines: (string | object)[]) =>
  writeFileSync(join(cwd, name), lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l)) + "\n").join(""));
const bytes = (name: string) => readFileSync(join(cwd, name), "latin1");
const ECHO = ["--", "sh", "-c", 'printf %s "$1"; cat; echo warn >&2; exit 3', "sh"];

const header = { type: "header", v: 1, kind: "cli", cmd: ["cat"], env: {}, timeout_ms: 10000 };
/** A case that prints `got` under `cat`, where `expected` was recorded. */
const differs = (id: string, expected: unknown, got: unknown, exit = 0) => ({
  type: "case", id, args: [], stdin: got, out: { exit, stdout: expected, stderr: "" },
});

before(() => {
  if (noBlood) return;
  const r = spawnSync("blood", ["build", "-o", BLOOD[0]!], { cwd: join(import.meta.dirname, "../blood"), encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

describe("the two versions", { skip: noBlood }, () => {
  test("write the same trace, and each replays the other's", () => {
    write(
      "in.jsonl",
      { args: ["é 😀"], stdin: "日本\u2028\n" },
      '{"args":["half \\ud83d"],"stdin":"\\ude00 and \\ud83d\\ude00"}',
      { args: [], stdin: { b64: "/wD+" } },
      { args: ["no stdin"], name: "é\u2028\u0007 😀" },
      "  ",
      { args: ['\t"q"\\\u0001\u007f/'], stdin: "a\r\n" },
      '{ "stdin" : {"x":[1e21,0.50,-0,1e-7,null],"2":1,"1":true,"b64":"aA=="}, "args" : [ ] }',
    );
    const options = ["--env", "BT_Z", "--env", "BT_A", "--env", "BT_Z", "--timeout", "0x1388"];
    const env = { BT_Z: "é😀", BT_A: "" };
    for (const [name, version] of [["node.jsonl", NODE], ["blood.jsonl", BLOOD]] as const) {
      const r = bloodify(version, ["record", "--inputs", "in.jsonl", "--out", name, ...options, ...ECHO], env);
      assert.deepEqual(r, { exit: 0, stdout: `recorded 6 cases to ${name}\n`, stderr: "" });
    }
    assert.equal(bytes("blood.jsonl"), bytes("node.jsonl"));
    for (const [name, version] of [["node.jsonl", BLOOD], ["blood.jsonl", NODE]] as const) {
      const r = bloodify(version, ["replay", name, ...ECHO]);
      assert.deepEqual(r, { exit: 0, stdout: "6 cases, 0 failed\n", stderr: "" });
    }
  });

  test("report a difference at the same character, with the same text around it", () => {
    const cases: object[] = [differs("é😀", "é😀 same", "é😀 same"), differs("exit", "", "", 300)];
    // Every cut lands once before, once inside and once after an emoji.
    for (const pad of ["", "x", "é", "日x"]) {
      const text = pad + "😀".repeat(50);
      cases.push(differs("middle", text, text.slice(0, 41) + "!" + text.slice(42)));
      cases.push(differs("shorter", text, pad + "😀".repeat(11)), differs("longer", pad + "😀".repeat(11), text));
    }
    cases.push(differs("half", "😀", "😁"), differs("bytes", "😀", { b64: "/w==" }), differs("control", "\u0000\n\u2028", '"\\'));
    write("differs.jsonl", header, ...cases, '{"type":"case","id":"\\ud800","name":"\\ud800 é\\n","args":[],"stdin":"","out":{"exit":1e0,"stdout":"\\ud800","stderr":""}}');
    const report = same(["replay", "differs.jsonl", "--", "cat"]);
    assert.equal(report.exit, 1);
    // Node counts UTF-16 units, so the two halves of an emoji are two characters.
    assert.match(report.stdout, /FAIL half\n {2}stdout: differs at character 1\n/);
    same(["replay", "differs.jsonl", "--json", "--", "cat"]);
  });

  test("report faults, traps and ignored stderr alike", () => {
    // Every script below must start within this limit, also on a slow machine. The first one takes all of it, six times.
    write("plain.jsonl", { ...header, timeout_ms: 2000 }, differs("c1", "", ""));
    for (const script of ["echo hi; sleep 30", "kill -TERM $$", "exit 101", "echo oops >&2"]) {
      for (const flags of [[], ["--json"], ["--ignore", "stderr"]]) same(["replay", "plain.jsonl", ...flags, "--", "sh", "-c", script]);
    }
    write("two.jsonl", { args: ["a"], stdin: "" }, '{"args":["b"],"name":"\\ud83d\\n\\u007f"}');
    for (const script of ["echo $$", "echo $$ >&2; echo $$", "exit 101", "kill -KILL $$"]) {
      assert.equal(same(["record", "--inputs", "two.jsonl", "--out", "never", "--", "sh", "-c", script]).exit, 1);
    }
  });

  test("compare the files in a fixture alike", () => {
    mkdirSync(join(cwd, "fixture/sub"), { recursive: true });
    for (const name of ["a.txt", "sub/b", "é 😀", "\uff5e"]) writeFileSync(join(cwd, "fixture", name), "one\n");
    writeFileSync(join(cwd, "fixture/run.sh"), "#!/bin/sh\necho ran\n");
    chmodSync(join(cwd, "fixture/run.sh"), 0o755);
    mkdirSync(join(cwd, "linked"));
    symlinkSync("../fixture", join(cwd, "linked/out"));
    writeFileSync(join(cwd, "write.mjs"), `import fs from "node:fs";
      fs.unlinkSync("sub/b"); fs.rmdirSync("sub"); fs.writeFileSync("sub", ""); fs.appendFileSync("a.txt", "two");
      for (const name of ["\u{1f600}", "\uff5e", "line\\nbreak"]) fs.writeFileSync(name, Buffer.from([255]));
      fs.mkdirSync("new/er", { recursive: true }); fs.symlinkSync("nowhere", "link"); console.log(process.argv[1]);`);
    write("writes.jsonl", { args: [], stdin: "" });
    const record = (out: string, fixture: string, ...cmd: string[]) => ["record", "--inputs", "writes.jsonl", "--out", out, "--fixture", fixture, "--", ...cmd];
    for (const [i, version] of [NODE, BLOOD].entries()) {
      assert.equal(bloodify(version, record(`writes-${i}`, "fixture", process.execPath, "./write.mjs")).exit, 0);
    }
    assert.equal(bytes("writes-1"), bytes("writes-0"));
    for (const [exit, ...cmd] of [
      [0, process.execPath, "write.mjs"], [1, "sh", "-c", "echo > link; mkdir line; echo > a.txt"], [1, "./run.sh"], [1, "true"],
      [2, "run.sh"], [2, "./nope"], [2, "./linked"], [2, "./write.mjs"],
    ] as [number, ...string[]][]) {
      assert.equal(same(["replay", "writes-0", "--", ...cmd]).exit, exit, cmd.join(" "));
      same(["replay", "writes-0", "--json", "--", ...cmd]);
    }
    for (const fixture of ["nope", "writes.jsonl", "", "linked", "fixture/"]) same(record("never", fixture, "true"));
    for (const script of ["echo $$ > pid", "echo hi > $(printf '\\377')", "ln -s $(printf '\\377') link", "mkfifo pipe", "pwd"]) same(record("never", "fixture", "sh", "-c", script));
    same(["fuzz", "writes-0", "--seed", "3", "--runs", "3", "--", "./run.sh"]);
    for (const [from, to] of [
      ['"fixture":"fixture"', '"fixture":1'], ['"fixture":"fixture"', '"fixture":"gone"'], [',"fixture":"fixture"', ""], ['"kind":"gone"', '"kind":"file"'],
      ['"kind":"gone"', '"kind":"zip"'], ['"kind":"gone"', '"kind":"gone","data":""'], ['"path":"a.txt"', '"path":1'], ['"path":"a.txt"', '"path":"\\ud800"'],
      ['"files":[', '"files":[1,'],
    ] as const) {
      const text = readFileSync(join(cwd, "writes-0"), "utf8");
      assert.ok(text.includes(from), from);
      writeFileSync(join(cwd, "writes-bad"), text.replace(from, () => to));
      assert.notEqual(same(["replay", "writes-bad", "--", "true"]).exit, 0);
    }
  });

  test("give the same message for a bad command line", () => {
    write("one.jsonl", { args: [], stdin: "" });
    const record = (...rest: string[]) => ["record", "--inputs", "one.jsonl", "--out", "x", ...rest];
    for (const args of [
      [], ["--help"], ["-h"], ["nope"], ["é😀"], ["record"], ["replay"], ["record", "--"], ["replay", "a", "--"],
      ["doctor", "--fast"], ["doctor", "x"], ["doctor", "-x"],
      ["analyze"], ["analyze", "a", "b"], ["analyze", "--json", "."], ["analyze", ""], ["analyze", "none"], ["analyze", "one.jsonl"], ["analyze", "--", "-x"],
      record(), record("--"), record("--nope", "--", "true"), record("-x", "--", "true"), record("-xyz", "--", "true"),
      record("-é", "--", "true"), record("-😀", "--", "true"), record("extra", "--", "true"), record("-", "--", "true"),
      record("--env", "--", "true"), record("--env", "-A", "--", "true"), record("--env=", "--", "true"), record("--env=-A", "--", "true"),
      record("--env", "BT_UNSET", "--", "true"), record("--env", "", "--", "true"), record("--=x", "--", "true"), record("--nope=x", "--", "true"),
      ...["0", "-1", "1.5", "", "x", "1e999", "1_000", "0x", "0xg", "0b2"].map((ms) => record(`--timeout=${ms}`, "--", "true")),
      ...["1e3", " 5000 ", "+5000", "0b1111101000", "0o7777", "5000."].map((ms) => record(`--timeout=${ms}`, "--", "true")),
      record("--", "bloodify-no-such-command"), record("--", "./one.jsonl"), record("--", "one.jsonl/x"),
      ["record", "--inputs", "one.jsonl", "--", "true"], ["record", "--out", "x", "--inputs", "--", "true"],
      ["replay", "--", "cat"], ["replay", "plain.jsonl", "b", "--", "cat"], ["replay", "-v", "plain.jsonl", "--", "cat"],
      ["replay", "--nope", "plain.jsonl", "--", "cat"], ["replay", "plain.jsonl", "--json=1", "--", "cat"],
      ["replay", "plain.jsonl", "--ignore", "stdout", "--", "cat"], ["replay", "plain.jsonl", "--ignore", "x", "--ignore", "stderr", "--", "cat"],
      ["replay", "plain.jsonl", "--time", "--json", "--", "cat"], ["replay", "plain.jsonl", "--time=1", "--", "cat"], ["replay", "plain.jsonl", "--time", "--", "false"],
      ["worth-it"], ["worth-it", "plain.jsonl", "b"], ["worth-it", "plain.jsonl", "--json"], ["worth-it", "nowhere.jsonl"], ["worth-it", "--", "differs.jsonl"],
    ]) {
      same(args);
    }
  });

  test("give the same message for a file they cannot use", () => {
    mkdirSync(join(cwd, "dir"));
    for (const file of ["none.jsonl", "dir", "none/é.jsonl", "plain.jsonl/x", "", "n".repeat(300)]) {
      assert.equal(same(["replay", file, "--", "cat"]).exit, 2);
      assert.equal(same(["record", "--inputs", "one.jsonl", "--out", file === "none.jsonl" ? "dir/" : file, "--", "true"]).exit, 2);
    }
    const good = JSON.stringify(header);
    for (const text of [
      "", "\n \u00a0\ufeff\n", "{", "\ufeff" + good, good, good + "\n{}", good + "\nnull", "[]", "1", good + "\n" + good,
      ...[{ v: 2 }, { v: "1" }, { kind: "http" }, { cmd: [] }, { cmd: [1] }, { cmd: "x" }, { env: { A: 1 } }, { env: [] }, { timeout_ms: 0 }, { timeout_ms: 1.5 }]
        .map((change) => JSON.stringify({ ...header, ...change })),
      ...[{ id: 1 }, { type: "x" }, { stdin: 1 }, { stdin: { b64: "%%" } }, { stdin: { b64: "YQ" } }, { args: [1] }, { args: {} }, { out: null }, { out: { exit: 0.5, stdout: "", stderr: "" } }]
        .map((change) => `${good}\n${JSON.stringify({ ...differs("c1", "", ""), ...change })}`),
    ]) {
      writeFileSync(join(cwd, "bad.jsonl"), text);
      assert.equal(same(["replay", "bad.jsonl", "--", "cat"]).exit, 2);
      assert.equal(same(["record", "--inputs", "bad.jsonl", "--out", "x", "--", "true"]).exit, 2);
    }
    for (const line of ['{"args":[],"stdin":"","é":1,"2":1}', '{"args":[],"stdin":"","b":1,"2":1}', '{"args":[],"stdin":"","\\ud800":1}']) {
      writeFileSync(join(cwd, "bad.jsonl"), line);
      assert.match(same(["record", "--inputs", "bad.jsonl", "--out", "x", "--", "true"]).stderr, /unknown key/);
    }
  });

  test("write into the file that is there", () => {
    for (const version of [NODE, BLOOD]) {
      write("kept.jsonl", "old and longer than nothing");
      chmodSync(join(cwd, "kept.jsonl"), 0o640);
      assert.equal(bloodify(version, ["record", "--inputs", "one.jsonl", "--out", "kept.jsonl", "--", "true"]).exit, 0);
      assert.equal(statSync(join(cwd, "kept.jsonl")).mode & 0o777, 0o640);
    }
    const printed = same(["record", "--inputs", "one.jsonl", "--out", "/dev/fd/1", "--", "true"]);
    assert.match(printed.stdout + printed.stderr, /header|ENXIO/);
  });

  /** A folder that holds only this program as `blood`, to use as PATH. */
  function fakeBlood(name: string, script: string): { PATH: string } {
    mkdirSync(join(cwd, name));
    writeFileSync(join(cwd, name, "blood"), `#!/bin/sh\n${script}\n`);
    chmodSync(join(cwd, name, "blood"), 0o755);
    return { PATH: `${join(cwd, name)}:/usr/bin:/bin` };
  }

  test("fuzz with the same inputs, and shorten them alike", () => {
    write(
      "fuzz-in.jsonl",
      { args: ["-n", "é 😀"], stdin: "1.0.0-rc.1\n v2.10.0\r\nBeta é 😀\n" },
      { args: [""], stdin: { b64: "/wBh4oI=" } },
      '{"args":["half \\ud83d"],"stdin":"\\ude00 x"}',
      { args: [], stdin: "" },
    );
    const original = ["--", "sh", "-c", 'printf "%s," "$@"; cat', "sh"];
    assert.equal(bloodify(NODE, ["record", "--inputs", "fuzz-in.jsonl", "--out", "fuzz.jsonl", ...original]).exit, 0);
    for (const [port, exit] of [["cat", 0], ["tr 0a 1b", 1], ["tr -d '\\377'; echo warn >&2", 1], ["exit 101", 1]] as const) {
      for (const [seed, flags] of [["1", []], ["4294967295", ["--args"]], ["0x10", ["--args", "--ignore", "stderr"]]] as const) {
        const args = ["fuzz", "fuzz.jsonl", "--runs", "12", "--seed", seed, ...flags];
        const reports = [NODE, BLOOD].map((version, i) => {
          const r = bloodify(version, [...args, "--out", `fuzz-${i}`, "--", "sh", "-c", `printf "%s," "$@"; ${port}`, "sh"]);
          return { ...r, out: bytes(`fuzz-${i}`) };
        });
        assert.deepEqual(reports[1], reports[0], `${port} ${args.join(" ")}`);
        assert.equal(reports[0]!.exit, exit, `${port} ${args.join(" ")}`);
      }
    }
    write("one-a.jsonl", { args: [], stdin: "a" });
    for (const script of ['[ "$(cat)" = a ] || echo $$', '[ "$(cat)" = a ] || exit 101', "echo a"]) {
      assert.equal(bloodify(NODE, ["record", "--inputs", "one-a.jsonl", "--out", "odd.jsonl", "--", "sh", "-c", script]).exit, 0);
      same(["fuzz", "odd.jsonl", "--runs", "8", "--seed", "5", "--", "echo", "a"]);
    }
    for (const args of [
      ["fuzz"], ["fuzz", "fuzz.jsonl"], ["fuzz", "--", "cat"], ["fuzz", "fuzz.jsonl", "--args=1", "--", "cat"], ["fuzz", "fuzz.jsonl", "--ignore", "x", "--", "cat"],
      ...["0", "1.5", "x", ""].map((n) => ["fuzz", "fuzz.jsonl", `--runs=${n}`, "--", "cat"]),
      ...["0", "-1", "4294967296", "x", ""].map((n) => ["fuzz", "fuzz.jsonl", `--seed=${n}`, "--", "cat"]),
      ["fuzz", "differs.jsonl", "--", "cat"], ["fuzz", "fuzz.jsonl", "--seed", "1", "--runs", "1", "--", "bloodify-no-such-command"],
      ["fuzz", "odd.jsonl", "--seed", "1", "--runs", "1", "--out", "no/where", "--", "echo", "a"],
    ]) assert.equal(same(args).exit, 2, args.join(" "));
  });

  test("analyze a project alike", () => {
    mkdirSync(join(cwd, "words"));
    // One file for each word that either language looks for.
    for (const [s, sign] of [...AGAINST, INPUT, CODE, ASYNC].entries()) {
      for (const end of ["js", "py"] as const) {
        for (const [w, word] of sign[end].entries()) {
          const module = word.startsWith("import ") ? word.slice(7) : undefined;
          const line = module === undefined ? word : end === "py" ? `from ${module}.x import y` : `require('node:${module}/x')`;
          write(`words/${s}-${w}.${end}`, "", line);
        }
      }
    }
    const words = same(["analyze", "words"]);
    const total = [...AGAINST, INPUT, CODE, ASYNC].reduce((sum, { js, py }) => sum + js.length + py.length, 0);
    // A file with only `async` or `await` has no function, so it is left out.
    assert.match(words.stdout, new RegExp(`\\n${total - ASYNC.js.length - ASYNC.py.length} JavaScript, .*\\nleft out: ${ASYNC.js.length + ASYNC.py.length} files`));

    mkdirSync(join(cwd, "odd/sub/deep"), { recursive: true });
    mkdirSync(join(cwd, "odd/.git"));
    mkdirSync(join(cwd, "odd/locked"));
    const odd = (name: string | Buffer, text: string) => writeFileSync(Buffer.concat([Buffer.from(join(cwd, "odd/")), Buffer.from(name)]), text, "latin1");
    odd("bytes.js", "\xff\xfe function \xe9fetch( x\r\n\r\n\tfetch(y)\r\n");
    odd("bom.js", "\xef\xbb\xbf// fetch(\nclass A {}");
    odd("sub/deep/a.py", "import os, socket as s;x\nfrom\ttime import x\nimport time;\n#open(1)\nopen(0)");
    odd("empty.py", "");
    for (const name of ["é.ts", "😀.ts", "～.ts", "B.ts", "a.ts", "x.d.ts", "x.min.js", "conftest.py"]) odd(name, "a => b");
    odd(Buffer.from([0xff, 0x2e, 0x6a, 0x73]), "a => b");
    symlinkSync("sub", join(cwd, "odd/link"));
    symlinkSync("odd", join(cwd, "odd-link"));
    chmodSync(join(cwd, "odd/locked"), 0);
    for (const dir of ["odd", "./odd/", "odd-link", join(cwd, "odd")]) {
      const { stdout } = same(["analyze", dir]);
      assert.match(stdout, /not read: 1 names that are not valid UTF-8/);
      // Root can open every folder.
      if (process.getuid?.() !== 0) assert.match(stdout, /\ncould not read: EACCES: permission denied, scandir '.*\/locked'\n$/);
    }
    chmodSync(join(cwd, "odd/locked"), 0o755);
    for (const dir of ["node", "examples", "templates"]) same(["analyze", join(import.meta.dirname, "..", dir)]);
  });

  test("print the same doctor report", () => {
    assert.equal(same(["doctor"]).exit, 0);
    assert.equal(same(["doctor"], { PATH: cwd }).exit, 2);
    const builds = 'if [ "$3" = -o ]; then printf "#!/bin/sh\\n" > "$4"; chmod +x "$4"; fi';
    for (const [name, script] of [
      ["agrees", `echo fake; ${builds}`],
      ["refuses", 'echo "é 😀 fake"; [ "$1" = --version ] && exit; printf "\\nbad \\377\\n\\n more \\n" >&2; exit 1'],
      ["builds-nothing", "echo fake"],
      ["dies", 'echo fake; [ "$1" = --version ] || kill -KILL $$'],
      ["broken", "echo no; exit 3"],
      ["empty-reports", 'case "$*" in *--json) echo "{}";; *) echo fake;; esac'],
      ["null-reports", 'case "$*" in *--json) echo null;; *) echo fake;; esac'],
      ["cut-reports", 'case "$*" in *--json) echo "{";; *) echo fake;; esac'],
      ["good-reports", `case "$*" in
        "test --json") echo '{"ok":true,"passed":1,"exit_code":0}';;
        "pkg graph --json") echo '{"root":"/","members":[{"name":"c","dir":"c"},{"name":"probe","dir":"."}]}';;
        "pkg info"*) echo '{"caps":["Stdio"],"allow_ffi":true,"ffi_deps":["c"]}';;
        *) echo fake;; esac`],
    ] as const) {
      assert.equal(same(["doctor"], fakeBlood(`doctor-${name}`, script)).exit, 2, name);
    }
  });

  /** A copy of examples/slug with its trace, in `cwd`. */
  function slug(name: string, edits: [file: string, from: string, to: string][] = []): void {
    cpSync(join(import.meta.dirname, "../examples/slug"), join(cwd, name), { recursive: true });
    const args = ["record", "--inputs", `${name}/in.jsonl`, "--out", `${name}/trace.jsonl`, "--", process.execPath, `${name}/slug.mjs`];
    assert.equal(bloodify(NODE, args).exit, 0);
    for (const [file, from, to] of edits) {
      const text = readFileSync(join(cwd, name, file), "utf8");
      assert.ok(text.includes(from), `${file} has no ${from}`);
      writeFileSync(join(cwd, name, file), text.replace(from, () => to));
    }
  }
  const gate = (name: string, ...extra: string[]) =>
    ["gate", `${name}/trace.jsonl`, "--port", `${name}/port`, "--held-out", `${name}/held.jsonl`, ...extra];

  const check = (name: string, ...extra: string[]) => ["check", `${name}/trace.jsonl`, "--port", `${name}/port`, ...extra];

  test("print the same gate and check report", () => {
    const main = "port/main.blood";
    const manifest = "port/package.blood";
    const caps = "caps: [.Env, .Stdio]";
    slug("passes");
    assert.equal(same(gate("passes")).exit, 0);
    assert.equal(same(check("passes", "--allow", "Fs", "--ignore", "stderr")).exit, 0);
    assert.equal(same(gate("passes", "--allow", "Fs", "--allow", "Net", "--ignore", "stderr")).exit, 0);
    for (const [name, exit, ...edits] of [
      ["fails-check", 1, [main, "let gap = false", 'let gap: bool = "no"']],
      ["fails-build", 1, [manifest, '    entry: "slug.main"\n', ""]],
      ["fails-replay", 1, [main, "slug: empty result", "slug: 😀 nothing left"]],
      ["fails-held-out", 1, [main, "let gap = false", 'if std.os.args().len() > 1 { std.sys.Stdio.eprintln("no") }\n    let gap = false']],
      ["asks-for-all", 1, [manifest, caps, 'caps: [.Fs, .Net, .Process, .Db], ffi: Ffi {}, test_caps: [.Fs]']],
      ["bad-manifest", 1, [manifest, caps, "caps: [.Bogus]"]],
      ["pinned", 2, [manifest, caps, `${caps}, toolchain: "9.9.9"`]],
      ["changed-original", 2, ["slug.mjs", "slug: empty result", "slug: changed since"]],
      ["unstable-original", 2, ["held.jsonl", "{", '{"args":["--pid"],"stdin":"a"}\n{']],
      ["bad-held-out", 2, ["held.jsonl", "{", "[]\n{"]],
      ["no-cases", 2, ["trace.jsonl", '"type":"header"', '"type":"other"']],
    ] as [string, number, ...[string, string, string][]][]) {
      slug(name, edits);
      if (name === "unstable-original") {
        // Only the held-out case is unstable, so the trace still replays.
        writeFileSync(join(cwd, name, "slug.mjs"), 'if (process.argv[2] === "--pid") console.log(process.pid);\n' + bytes(`${name}/slug.mjs`).replace(/^#!.*\n/, ""), "latin1");
      }
      const r = same(gate(name), { BLOOD_TOOLCHAIN_AUTO: "0" });
      assert.equal(r.exit, exit, name + r.stdout + r.stderr);
      assert.match(r.stdout, /note: file and network side effects are not checked\n$/);
      if (["fails-replay", "changed-original"].includes(name)) assert.equal(same(check(name)).exit, exit, name);
    }
  });

  test("run an agent in the same way, and tell it the same", () => {
    write("agent.sh", "cat >> tasks", "echo hi 😀; echo warn >&2", "[ -e loop/port ] && exit 3", "cp -r loop/ready loop/port");
    const runs = [NODE, BLOOD].map((version) => {
      rmSync(join(cwd, "loop"), { recursive: true, force: true });
      rmSync(join(cwd, "tasks"), { force: true });
      slug("loop", [["port/main.blood", "slug: empty result", "slug: 😀 nothing left"]]);
      renameSync(join(cwd, "loop/port"), join(cwd, "loop/ready"));
      const port = (...options: string[]) => bloodify(version, ["port", "loop/trace.jsonl", "--port", "loop/port", ...options, "--", "sh", "agent.sh"]);
      const first = port();
      // Now the package is there, and fails before the first round, then passes.
      const second = port("--allow", "Net", "--allow", "Fs", "--rounds", "1");
      return { ...first, tasks: bytes("tasks"), second, third: port("--ignore", "stderr") };
    });
    assert.deepEqual(runs[1], runs[0]);
    assert.equal(runs[0]!.exit, 1);
    assert.match(runs[0]!.stdout, /\nround 2 of 5\n.*\nwarn the agent exited 3\n[^]*\nstopped: the same failure came twice\nport failed\n$/);
    assert.match(runs[0]!.tasks, /\nThe last check failed:\n\nFAIL replay of 7 cases: /);
    assert.deepEqual([runs[0]!.second.exit, runs[0]!.third.exit], [1, 0]);
    for (const args of [["port"], ["port", "--", "x"], ["port", "x", "--held-out", "y", "--port", "z", "--", "x"], ["port", "x", "--port", "y", "--rounds", "1.5", "--", "x"]]) {
      assert.equal(same(args).exit, 2, args.join(" "));
    }
  });

  test("give the same message when gate or check cannot start", () => {
    slug("refused");
    symlinkSync("refused/port", join(cwd, "alias"));
    symlinkSync("nowhere", join(cwd, "dangling"));
    symlinkSync("refused/held.jsonl", join(cwd, "link-to-held"));
    cpSync(join(cwd, "refused/held.jsonl"), join(cwd, "refused/port/held.jsonl"));
    symlinkSync("../held.jsonl", join(cwd, "refused/port/link-out"));
    const held = (path: string, port = "refused/port") => ["gate", "refused/trace.jsonl", "--held-out", path, "--port", port];
    // No blood here, so a command line that gets that far says so.
    const env = { PATH: cwd };
    for (const args of [
      ["check"], ["check", "x"], ["check", "x", "--held-out", "y"], check("refused"), check("missing"), check("refused", "extra"), check("refused", "--allow", "x"),
      ["gate"], ["gate", "-x"], ["gate", "--fast"], ["gate", "x", "--port"], ["gate", "x", "--port", "--held-out"],
      gate("refused", "--allow", "Stdio"), gate("refused", "--allow", ""), gate("refused", "--ignore", "stdout"), gate("refused", "extra"),
      gate("refused"), gate("missing"), held("refused/held.jsonl", "alias"), held("refused/held.jsonl", "refused"), held("refused/held.jsonl", "dangling"),
      held("link-to-held"), held("refused/../refused/held.jsonl"), held("./refused//held.jsonl"), held(join(cwd, "refused/held.jsonl")),
      held("refused/port/held.jsonl"), held("alias/held.jsonl"), held("alias/../port/held.jsonl"), held("refused/port/link-out"),
      held("refused/port/held.jsonl", "alias/"), held("refused/port"), held("refused/port/"), held("refused/port/.."), held("."), held("/"),
      held("nowhere"), held("dangling"), held("refused/held.jsonl/"), held("refused/held.jsonl/x"), held(""), held("refused/in.jsonl"),
    ]) {
      assert.equal(same(args, env).exit, 2, args.join(" "));
    }
  });
});

describe("the Blood version", { skip: noBlood }, () => {
  const tmp = join(cwd, "tmp");
  before(() => mkdirSync(tmp));

  /** Start it with `blood` replaced by a script that reports, then hangs. Send `signal` once it does. */
  async function interrupt(args: string[], signal: NodeJS.Signals, prefix: string[] = []) {
    const started = join(cwd, "started");
    rmSync(started, { force: true });
    const env = { ...process.env, TMPDIR: tmp, PATH: `${join(cwd, "hangs")}:${process.env.PATH}`, STARTED: started };
    const [bin = "", ...rest] = [...prefix, ...BLOOD, ...args];
    const child = spawn(bin, rest, { cwd, env, stdio: "ignore" });
    const ended = new Promise<number | null>((resolve) => child.on("close", resolve));
    while (!existsSync(started) || readFileSync(started, "utf8") === "") await new Promise((resolve) => setTimeout(resolve, 10));
    const [running, modes] = readFileSync(started, "utf8").trim().split("\n") as [string, string];
    child.kill(signal);
    return { child, ended, running: Number(running), modes };
  }
  /** What Bloodify left in TMPDIR. Blood itself leaves a `blood-publish` folder there. */
  const left = () => readdirSync(tmp).filter((name) => name.startsWith("bloodify-"));
  const alive = (pid: number): boolean => {
    try {
      // A zombie has ended, and only waits for its parent.
      return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
    } catch {
      return false;
    }
  };

  test("stops its program and removes its private folder on every signal that asks it to stop", async () => {
    mkdirSync(join(cwd, "hangs"));
    writeFileSync(join(cwd, "hangs/blood"), '#!/bin/sh\n[ "$1" = --version ] && echo fake && exit\nmode=$(stat -c %a "$TMPDIR"/*)\nprintf "%s\\n%s\\n" $$ "$mode" > "$STARTED.new"\nmv "$STARTED.new" "$STARTED"\nexec sleep 60\n');
    chmodSync(join(cwd, "hangs/blood"), 0o755);
    for (const [signal, exit] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129], ["SIGQUIT", 131]] as const) {
      const { ended, running, modes } = await interrupt(["doctor"], signal);
      assert.equal(await ended, exit, signal);
      assert.equal(modes, "700");
      assert.deepEqual(left(), [], signal);
      assert.equal(alive(running), false, signal);
    }
    writeFileSync(join(cwd, "hang.sh"), 'echo $$ > "$STARTED"; exec sleep 60\n');
    const replaying = await interrupt(["replay", "plain.jsonl", "--", "sh", "hang.sh"], "SIGINT");
    assert.equal(await replaying.ended, 130);
    assert.equal(alive(replaying.running), false);
  });

  test("keeps running when it was started to ignore a signal", async () => {
    const { child, ended } = await interrupt(["doctor"], "SIGHUP", ["nohup"]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(child.exitCode, null);
    child.kill("SIGTERM");
    assert.equal(await ended, 143);
    assert.deepEqual(left(), []);
  });

  test("leaves no folder behind, whatever the outcome", () => {
    const env = { TMPDIR: tmp, BLOOD_TOOLCHAIN_AUTO: "0" };
    for (const [name, exit] of [["passes", 0], ["fails-check", 1], ["fails-replay", 1], ["fails-held-out", 1], ["asks-for-all", 1], ["pinned", 2], ["changed-original", 2], ["unstable-original", 2]] as const) {
      const args = ["gate", `${name}/trace.jsonl`, "--port", `${name}/port`, "--held-out", `${name}/held.jsonl`];
      assert.equal(bloodify(BLOOD, args, env).exit, exit, name);
      assert.deepEqual(left(), [], name);
    }
    assert.equal(bloodify(BLOOD, ["doctor"], env).exit, 0);
    assert.deepEqual(left(), []);
    const nowhere = bloodify(BLOOD, ["doctor"], { TMPDIR: join(cwd, "nowhere") });
    assert.equal(nowhere.exit, 2);
    assert.match(nowhere.stderr, /^bloodify: ENOENT: no such file or directory, mkdir /);
  });
});
