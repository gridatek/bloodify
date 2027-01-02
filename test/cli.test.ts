import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BIN, ENTRY } from "./bloodify.ts";

const cwd = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(cwd, { recursive: true }));

function bloodify(args: string[], env = {}) {
  const r = spawnSync(BIN, [...ENTRY, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
}

writeFileSync(join(cwd, "in.jsonl"), '{"args":["a"],"stdin":"1"}\n{"args":["b"],"stdin":"2"}\n');
const recordTo = (out: string, ...rest: string[]) => bloodify(["record", "--inputs", "in.jsonl", "--out", out, ...rest]);

test("record then replay: 0 on a match, 1 on a mismatch", () => {
  assert.deepEqual(recordTo("t.jsonl", "--", "echo", "hi"), {
    exit: 0,
    stdout: "recorded 2 cases to t.jsonl\n",
    stderr: "",
  });
  assert.deepEqual(bloodify(["replay", "t.jsonl", "--", "echo", "hi"]), {
    exit: 0,
    stdout: "2 cases, 0 failed\n",
    stderr: "",
  });
  const bad = bloodify(["replay", "t.jsonl", "--json", "--", "echo", "ho"]);
  assert.equal(bad.exit, 1);
  assert.deepEqual(JSON.parse(bad.stdout), {
    pass: false,
    total: 2,
    failed: 2,
    cases: [
      { id: "c1", pass: false, diffs: [{ field: "stdout", expected: "hi a\n", actual: "ho a\n" }] },
      { id: "c2", pass: false, diffs: [{ field: "stdout", expected: "hi b\n", actual: "ho b\n" }] },
    ],
  });
});

test("a failed replay ends with a hint about changed files, but not with --json", () => {
  writeFileSync(join(cwd, "read.txt"), "old\n");
  writeFileSync(join(cwd, "reads.jsonl"), '{"args":["read.txt"]}\n');
  assert.equal(bloodify(["record", "--inputs", "reads.jsonl", "--out", "reads.trace", "--", "cat"]).exit, 0);
  assert.match(readFileSync(join(cwd, "reads.trace"), "utf8"), /"args":\["read.txt"\],"stdin":"","out"/);
  assert.doesNotMatch(bloodify(["replay", "reads.trace", "--", "cat"]).stdout, /hint/);
  writeFileSync(join(cwd, "read.txt"), "new\n");
  const r = bloodify(["replay", "reads.trace", "--", "cat"]);
  assert.equal(r.exit, 1);
  assert.match(r.stdout, /\n1 cases, 1 failed\nhint: files that the program reads may have changed since record\. If so, record again\n$/);
  assert.doesNotMatch(bloodify(["replay", "reads.trace", "--json", "--", "cat"]).stdout, /hint/);
});

test("a case name is recorded, and shown when the case is rejected or fails", () => {
  writeFileSync(join(cwd, "named.jsonl"), '{"args":["a"],"name":"first one"}\n{"args":["b"]}\n');
  const record = (...cmd: string[]) => bloodify(["record", "--inputs", "named.jsonl", "--out", "named.trace", "--", ...cmd]);
  assert.match(record("sh", "-c", "echo $$").stderr, /^c1 "first one": unstable stdout\nc2: unstable stdout\n/);
  assert.equal(record("echo").exit, 0);
  assert.match(readFileSync(join(cwd, "named.trace"), "utf8"), /\n{"type":"case","id":"c1","name":"first one","args":\["a"\],"stdin":"",/);
  const replay = (...rest: string[]) => bloodify(["replay", "named.trace", ...rest]).stdout;
  assert.match(replay("--", "echo", "x"), /^FAIL c1 "first one"\n {2}stdout: [^]*\nFAIL c2\n/);
  // Only the failed case is listed.
  assert.match(replay("--", "sh", "-c", '[ "$1" = b ] || echo "$1"', "sh"), /^FAIL c2\n[^]*\n2 cases, 1 failed\nhint/);
  assert.deepEqual(JSON.parse(replay("--json", "--", "echo")).cases, [{ id: "c1", name: "first one", pass: true, diffs: [] }, { id: "c2", pass: true, diffs: [] }]);
});

test("replay --ignore stderr", () => {
  assert.equal(recordTo("err.jsonl", "--", "sh", "-c", "echo one >&2").exit, 0);
  const port = ["--", "sh", "-c", "echo two >&2"];
  assert.equal(bloodify(["replay", "err.jsonl", ...port]).exit, 1);
  assert.equal(bloodify(["replay", "err.jsonl", "--ignore", "stderr", ...port]).exit, 0);
});

test("replay --time and worth-it time the original, without changing the exit code", () => {
  writeFileSync(join(cwd, "sleeps.jsonl"), '{"args":["0"]}\n{"args":["0.1"]}\n');
  const original = ["--", "sh", "-c", 'echo >> original-runs; sleep "$1"; echo done', "sh"];
  assert.equal(bloodify(["record", "--inputs", "sleeps.jsonl", "--out", "time.jsonl", ...original]).exit, 0);
  const runs = () => readFileSync(join(cwd, "original-runs"), "utf8").length;
  const before = runs();
  const replay = (...rest: string[]) => bloodify(["replay", "time.jsonl", ...rest]);

  const r = replay("--time", "--", "echo", "done");
  assert.equal(r.exit, 1);
  assert.match(r.stdout, /\ntime: not compared, because the replay failed\n$/);
  assert.equal(runs(), before);

  const faster = replay("--time", "--", "sh", "-c", "echo done");
  assert.equal(faster.exit, 0);
  assert.match(faster.stdout, /^2 cases, 0 failed\ntime, without startup \(original [\d.]+ ms, port [\d.]+ ms\):\n {2}c2: original [\d.]+ ms, port [\d.]+ ms: port .+ faster.*\n {2}1 case is mostly startup, not compared\nnote: .+\n$/);
  assert.equal(runs() - before, 2 * 11);

  const worth = bloodify(["worth-it", "time.jsonl"]);
  assert.equal(worth.exit, 0);
  assert.match(worth.stdout, /^2 cases, the original ran 10 times on each\nstartup takes at most [\d.]+ ms, the time of the fastest case \(c1\)\n {2}c2: 1\d\d\.\d ms, at most \d+% is startup\n/);
});

test("replay --time and worth-it start every run in a fresh copy of the fixture", () => {
  mkdirSync(join(cwd, "timed"));
  writeFileSync(join(cwd, "timed/log.txt"), "start\n");
  writeFileSync(join(cwd, "log.txt"), "start\n");
  // Exits 1 when it finds what an earlier run wrote, and then it has no times.
  const script = '[ "$(cat log.txt)" = start ] && echo more >> log.txt && echo > new.txt';
  const r = bloodify(["record", "--inputs", "in.jsonl", "--out", "timed.trace", "--fixture", "timed", "--", "sh", "-c", script]);
  assert.equal(r.exit, 0, r.stderr);
  const timed = bloodify(["replay", "timed.trace", "--time", "--", "sh", "-c", script]);
  assert.equal(timed.exit, 0);
  assert.match(timed.stdout, /\ntime(: not compared, every case is mostly startup \(original|, without startup)/);
  const worth = bloodify(["worth-it", "timed.trace"]);
  assert.deepEqual([worth.exit, worth.stderr], [0, ""]);
  assert.deepEqual(readdirSync(join(cwd, "timed")), ["log.txt"]);
  assert.equal(readFileSync(join(cwd, "timed/log.txt"), "utf8"), "start\n");
  assert.equal(readFileSync(join(cwd, "log.txt"), "utf8"), "start\n");
  assert.equal(existsSync(join(cwd, "new.txt")), false);
});

test("without a working original, replay --time has no times and worth-it exits 2", () => {
  writeFileSync(join(cwd, "version"), "old");
  assert.equal(recordTo("drift.jsonl", "--", "sh", "-c", "cat version").exit, 0);
  writeFileSync(join(cwd, "version"), "new");
  const r = bloodify(["replay", "drift.jsonl", "--time", "--", "sh", "-c", "printf old"]);
  assert.equal(r.exit, 0);
  assert.match(r.stdout, /^2 cases, 0 failed\ntime: not compared\. the original no longer reproduces the trace/);
  const worth = bloodify(["worth-it", "drift.jsonl"]);
  assert.equal(worth.exit, 2);
  assert.match(worth.stderr, /^bloodify: the original no longer reproduces the trace/);

  // Right the first time, then gone.
  rmSync(join(cwd, "version"));
  assert.equal(recordTo("once.jsonl", "--", "sh", "-c", "exit 0").exit, 0);
  const once = readFileSync(join(cwd, "once.jsonl"), "utf8").replace("exit 0", "echo >> count; [ $(wc -l < count) -le 2 ]");
  writeFileSync(join(cwd, "once.jsonl"), once);
  assert.match(bloodify(["worth-it", "once.jsonl"]).stderr, /^bloodify: c1: sh timed out or ended differently while it was timed\n$/);
});

test("record saves only the env vars that --env names", () => {
  const args = ["record", "--inputs", "in.jsonl", "--out", "env.jsonl", "--env", "BT_A", "--env", "BT_B", "--timeout", "5000"];
  assert.equal(bloodify([...args, "--", "echo"], { BT_A: "1", BT_B: "", BT_SECRET: "s3cret" }).exit, 0);
  const text = readFileSync(join(cwd, "env.jsonl"), "utf8");
  assert.deepEqual(JSON.parse(text.split("\n")[0]!), {
    type: "header",
    v: 1,
    kind: "cli",
    cmd: ["echo"],
    env: { BT_A: "1", BT_B: "" },
    timeout_ms: 5000,
  });
  assert.doesNotMatch(text, /s3cret/);
});

test("record writes nothing when a case is unstable", () => {
  const r = recordTo("unstable.jsonl", "--", "sh", "-c", "echo $$");
  assert.equal(r.exit, 1);
  assert.match(r.stderr, /^c1: unstable stdout\nc2: unstable stdout\n2 cases rejected/);
  assert.equal(existsSync(join(cwd, "unstable.jsonl")), false);
});

test("with --fixture, every run starts in a fresh copy of the folder, and the files it leaves are compared", () => {
  mkdirSync(join(cwd, "fixture/sub"), { recursive: true });
  writeFileSync(join(cwd, "fixture/a.txt"), "one\n");
  writeFileSync(join(cwd, "fixture/old.txt"), "old\n");
  writeFileSync(join(cwd, "fixture/sub/b.txt"), "b\n");
  writeFileSync(join(cwd, "write.mjs"), `import fs from "node:fs";
if (process.argv[2] === "look") console.log(fs.readdirSync(".").join());
else {
  fs.appendFileSync("a.txt", "two\\n");
  fs.writeFileSync("sub/b.txt", "b\\n");
  fs.writeFileSync("new.bin", Buffer.from([255]));
  fs.unlinkSync("old.txt");
  fs.mkdirSync("dir");
  fs.symlinkSync("a.txt", "link");
}
`);
  writeFileSync(join(cwd, "writes.jsonl"), '{"args":["write"]}\n{"args":["look"]}\n');
  const record = (...rest: string[]) => bloodify(["record", "--inputs", "writes.jsonl", "--out", "writes.trace", ...rest]);
  // The command names write.mjs from this folder, not from the copy.
  assert.deepEqual(record("--fixture", "fixture", "--", process.execPath, "write.mjs"), {
    exit: 0,
    stdout: "recorded 2 cases to writes.trace\nnote: writes outside the copy of fixture are not caught\n",
    stderr: "",
  });
  const [header, write, look] = readFileSync(join(cwd, "writes.trace"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(header.fixture, "fixture");
  assert.deepEqual(write.out.files, [
    { path: "a.txt", kind: "file", data: "one\ntwo\n" },
    { path: "dir", kind: "folder" },
    { path: "link", kind: "link", data: "a.txt" },
    { path: "new.bin", kind: "file", data: { b64: "/w==" } },
    { path: "old.txt", kind: "gone" },
  ]);
  assert.deepEqual(look.out, { exit: 0, stdout: "a.txt,old.txt,sub\n", stderr: "", files: [] });
  assert.equal(readFileSync(join(cwd, "fixture/a.txt"), "utf8"), "one\n");

  const replay = (...cmd: string[]) => bloodify(["replay", "writes.trace", "--", ...cmd]);
  assert.equal(replay(process.execPath, "write.mjs").exit, 0);
  const bad = replay("sh", "-c", 'if [ "$1" = look ]; then echo a.txt,old.txt,sub; echo > extra; else echo six > a.txt; echo > link; mkdir dir; fi', "sh");
  assert.equal(bad.exit, 1);
  assert.ok(bad.stdout.includes(`FAIL c1
  file "a.txt": differs at character 0
    expected "one\\ntwo\\n"
    got      "six\\n"
  file "link": expected a link, got written
  file "new.bin": expected written, got no change
  file "old.txt": expected deleted, got no change
FAIL c2
  file "extra": expected no change, got written
2 cases, 2 failed
`), bad.stdout);

  // No trace when the files differ between runs, or cannot be read.
  assert.match(record("--fixture", "fixture", "--", "sh", "-c", "echo $$ > pid").stderr, /^c1: unstable files\n/);
  writeFileSync(join(cwd, "bad-name.mjs"), 'import fs from "node:fs";\nfs.writeFileSync(Buffer.from([255]), "");\n');
  assert.match(record("--fixture", "fixture", "--", process.execPath, "bad-name.mjs").stderr, /^c1: left files that cannot be read: a name is not UTF-8\n/);
  // A write through a link could change a real file.
  symlinkSync("../read.txt", join(cwd, "fixture/sub/out"));
  const linked = record("--fixture", "fixture", "--", "true");
  assert.deepEqual(linked, { exit: 2, stdout: "", stderr: "bloodify: fixture fixture: sub/out is a link or a special file, which cannot be copied safely\n" });
});

test("fuzz: 0 when nothing differs, 1 when something does, with the inputs in --out", () => {
  writeFileSync(join(cwd, "words.jsonl"), '{"args":["-"],"stdin":"one b\\ntwo\\n"}\n');
  assert.equal(bloodify(["record", "--inputs", "words.jsonl", "--out", "fuzz.jsonl", "--", "cat"]).exit, 0);
  const fuzz = (...rest: string[]) => bloodify(["fuzz", "fuzz.jsonl", "--runs", "20", ...rest]);
  const good = fuzz("--seed", "7", "--out", "same.jsonl", "--", "cat");
  assert.deepEqual(good, { exit: 0, stdout: "seed 7\n20 inputs: 20 matched, 0 differed, 0 skipped\n", stderr: "" });
  assert.equal(readFileSync(join(cwd, "same.jsonl"), "utf8"), "");

  const port = ["--", "sh", "-c", "tr b x"];
  const bad = fuzz("--seed", "7", "--out", "differs.jsonl", ...port);
  assert.equal(bad.exit, 1);
  assert.match(bad.stdout, /^seed 7\nFAIL {"args":\["-"\],"stdin":"b"}\n/);
  // Without --seed it picks one, and the printed seed gives the same again.
  const random = fuzz(...port);
  assert.deepEqual(fuzz("--seed", /^seed (\d+)\n/.exec(random.stdout)![1]!, ...port), random);
  // What --out writes is ready to record.
  assert.equal(bloodify(["record", "--inputs", "differs.jsonl", "--out", "found.jsonl", "--", "cat"]).exit, 0);
  assert.equal(bloodify(["replay", "found.jsonl", ...port]).exit, 1);
});

test("fuzz does not shorten an input where the port times out, and stops when a shorter one does", () => {
  // Every program below must start within this limit, also on a slow machine. Each of the six hangs takes all of it.
  const limit = 2000;
  writeFileSync(join(cwd, "hang.jsonl"), '{"args":[],"stdin":"one b\\ntwo\\nthree\\n"}\n');
  assert.equal(bloodify(["record", "--inputs", "hang.jsonl", "--out", "hang.trace", "--timeout", String(limit), "--", "cat"]).exit, 0);
  const portRuns = (script: string) => {
    rmSync(join(cwd, "port-runs"), { force: true });
    const r = bloodify(["fuzz", "hang.trace", "--runs", "3", "--seed", "1", "--", "sh", "-c", `echo >> port-runs; ${script}`]);
    assert.equal(r.exit, 1);
    return { stdout: r.stdout, runs: readFileSync(join(cwd, "port-runs"), "utf8").length };
  };
  const hangs = portRuns("exec sleep 30");
  assert.equal(hangs.runs, 3);
  assert.ok(hangs.stdout.endsWith(`: timed out after ${limit} ms\n3 inputs: 0 matched, 3 differed, 0 skipped\n`), hangs.stdout);
  // Wrong on every input, and the first shorter one, which is empty, hangs.
  const later = portRuns('x=$(cat); [ -n "$x" ] || exec sleep 30');
  assert.equal(later.runs, 6);
  assert.doesNotMatch(later.stdout, /timed out/);
});

test("fuzz does not pass when most inputs were skipped, or when the original has changed", () => {
  writeFileSync(join(cwd, "a.jsonl"), '{"args":[],"stdin":"a"}\n');
  const unstable = ["--", "sh", "-c", '[ "$(cat)" = a ] && echo ok || echo $$'];
  assert.equal(bloodify(["record", "--inputs", "a.jsonl", "--out", "skips.jsonl", ...unstable]).exit, 0);
  const r = bloodify(["fuzz", "skips.jsonl", "--runs", "10", "--seed", "7", "--", "echo", "ok"]);
  assert.equal(r.exit, 2);
  assert.match(r.stdout, /\n10 inputs: 0 matched, 0 differed, 10 skipped\nnote: .* The first one: unstable stdout\n$/);
  assert.equal(r.stderr, "bloodify: most inputs were skipped, so this is not a pass\n");

  writeFileSync(join(cwd, "text"), "old");
  assert.equal(bloodify(["record", "--inputs", "a.jsonl", "--out", "old.jsonl", "--", "cat", "text"]).exit, 0);
  writeFileSync(join(cwd, "text"), "new");
  const changed = bloodify(["fuzz", "old.jsonl", "--", "cat", "text"]);
  assert.equal(changed.exit, 2);
  assert.match(changed.stderr, /the original no longer reproduces the trace/);
});

test("every command that reads a trace lists the calls that were refused while recording", () => {
  recordTo("refused.jsonl", "--", "echo");
  const text = readFileSync(join(cwd, "refused.jsonl"), "utf8");
  writeFileSync(join(cwd, "refused.jsonl"), `${text}{"type":"refused","call":7,"why":"the result is a Date"}\n`);
  mkdirSync(join(cwd, "refused"));
  writeFileSync(join(cwd, "refused/package.blood"), "");
  for (const args of [
    ["replay", "refused.jsonl", "--", "echo"],
    ["worth-it", "refused.jsonl"],
    ["fuzz", "refused.jsonl", "--", "echo"],
    ["check", "refused.jsonl", "--port", "refused"],
    ["gate", "refused.jsonl", "--port", "refused", "--held-out", "in.jsonl"],
  ]) {
    const r = bloodify(args);
    assert.equal(r.exit, 2, args.join(" "));
    assert.match(r.stderr, /refused\.jsonl: some calls were refused while recording\ncall 7: the result is a Date\nTo fix this, .+\n$/);
  }
});

test("analyze ranks the files of a project, and says what it did not read", () => {
  for (const [path, text] of [
    ["slug.mjs", "const f = (x) => x;\nf(readFileSync(0));\n"],
    ["lib/wait.ts", "export async function wait() {}\n"],
    ["lib/pure.py", "def pure(x):\n    return x\n"],
    ["lib/read.js", "// Reads a file\nexport function read(f) { return readFileSync(f); }\n"],
    ["server.js", 'import { createServer } from "http";\nconst now = () => Date.now();\n'],
    ["pick.py", "import random\n"],
    ["settings.js", "export default { a: 1 };\n"],
    ["slug.test.mjs", "fetch(x)\n"],
    ["test_slug.py", "open(x)\n"],
    ["node_modules/x/index.js", "fetch(x)\n"],
    ["README.md", "fetch(x)\n"],
  ] as const) {
    mkdirSync(join(cwd, "app", path, ".."), { recursive: true });
    writeFileSync(join(cwd, "app", path), text);
  }
  symlinkSync("slug.mjs", join(cwd, "app/link.mjs"));
  assert.deepEqual(bloodify(["analyze", "app"]), {
    exit: 0,
    stdout: `A rough guide, from a text search in each file alone. It misses things, such as what an imported file does,
and can be wrong. Read a file before you port it.

nothing found that speaks against a port:
1. slug.mjs: 2 lines, reads stdin or arguments
2. lib/pure.py: 2 lines
3. lib/wait.ts: 1 lines, async code

seems to use files, which a port may do only with --allow Fs:
4. lib/read.js: 2 lines, files (line 2)

seems to do something that a port may not do, or that changes from run to run:
5. pick.py: 1 lines, random values (line 1)
6. server.js: 2 lines, network (line 1), time (line 2)

6 JavaScript, TypeScript and Python files ranked
left out: 1 files without functions or input
not read: 2 tests, minified files or type declarations
not read: folders named node_modules
not read: 1 links
`,
    stderr: "",
  });
});

test("usage and toolchain errors exit 2 with a message and no stack", () => {
  recordTo("ok.jsonl", "--", "echo");
  for (const [args, message] of [
    [[], /^bloodify: usage:/],
    [["nope"], /unknown command "nope"/],
    [["doctor", "--fast"], /--fast/],
    [["analyze"], /exactly one folder/],
    [["analyze", "none"], /ENOENT/],
    [["analyze", "in.jsonl"], /ENOTDIR/],
    [["record", "--inputs", "in.jsonl", "--out", "x"], /missing -- <cmd>/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--"], /missing -- <cmd>/],
    [["record", "--inputs", "in.jsonl", "--", "echo"], /needs --inputs and --out/],
    [["record", "--inputs", "none.jsonl", "--out", "x", "--", "echo"], /ENOENT/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--timeout", "0", "--", "echo"], /--timeout/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--env", "BT_UNSET", "--", "echo"], /BT_UNSET: not set/],
    [["record", "--inputs", "in.jsonl", "--out", "x", "--", "bloodify-no-such-command"], /cannot run/],
    [["replay", "--", "echo"], /exactly one trace file/],
    [["replay", "in.jsonl", "--", "echo"], /in.jsonl:1: expected a v1 cli trace header/],
    [["replay", "ok.jsonl", "--ignore", "stdout", "--", "echo"], /--ignore only takes stderr/],
    [["replay", "ok.jsonl", "--time", "--json", "--", "echo"], /--time does not work with --json/],
    [["worth-it"], /exactly one trace file/],
    [["worth-it", "ok.jsonl", "--", "echo"], /exactly one trace file/],
    [["fuzz", "ok.jsonl"], /missing -- <cmd>/],
    [["fuzz", "ok.jsonl", "--runs", "0", "--", "echo"], /--runs/],
    [["fuzz", "ok.jsonl", "--seed", "0", "--", "echo"], /--seed/],
    [["fuzz", "ok.jsonl", "--", "bloodify-no-such-command"], /cannot run/],
    [["replay", "ok.jsonl", "--", "bloodify-no-such-command"], /cannot run/],
  ] as [string[], RegExp][]) {
    const r = bloodify(args);
    assert.equal(r.exit, 2, args.join(" "));
    assert.match(r.stderr, message);
    assert.doesNotMatch(r.stderr, /\n {4}at /);
  }
  assert.equal(existsSync(join(cwd, "x")), false);
});

test("doctor exits 2 without a toolchain, and --help exits 0", () => {
  const r = bloodify(["doctor"], { PATH: cwd });
  assert.deepEqual(r, { exit: 2, stdout: "FAIL blood runs: cannot run blood: ENOENT\n", stderr: "" });
  assert.equal(bloodify(["--help"]).exit, 0);
});
