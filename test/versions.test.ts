import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

// The Blood version must do exactly what the Node version does, down to the byte.
const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;
const cwd = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(cwd, { recursive: true }));

const NODE = [process.execPath, join(import.meta.dirname, "../node/src/cli.ts")];
const BLOOD = [join(cwd, "bloodify")];

function bloodify([bin = "", ...entry]: string[], args: string[], env = {}) {
  const r = spawnSync(bin, [...entry, ...args], { cwd, encoding: "latin1", env: { ...process.env, ...env } });
  return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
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

describe("the two versions", { skip: noBlood }, () => {
  before(() => {
    const r = spawnSync("blood", ["build", "-o", BLOOD[0]!], { cwd: join(import.meta.dirname, "../blood"), encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test("write the same trace, and each replays the other's", () => {
    write(
      "in.jsonl",
      { args: ["é 😀"], stdin: "日本\u2028\n" },
      '{"args":["half \\ud83d"],"stdin":"\\ude00 and \\ud83d\\ude00"}',
      { args: [], stdin: { b64: "/wD+" } },
      "  ",
      { args: ['\t"q"\\\u0001\u007f/'], stdin: "a\r\n" },
      '{ "stdin" : {"x":[1e21,0.50,-0,1e-7,null],"2":1,"1":true,"b64":"aA=="}, "args" : [ ] }',
    );
    const options = ["--env", "BT_Z", "--env", "BT_A", "--env", "BT_Z", "--timeout", "0x1388"];
    const env = { BT_Z: "é😀", BT_A: "" };
    for (const [name, version] of [["node.jsonl", NODE], ["blood.jsonl", BLOOD]] as const) {
      const r = bloodify(version, ["record", "--inputs", "in.jsonl", "--out", name, ...options, ...ECHO], env);
      assert.deepEqual(r, { exit: 0, stdout: `recorded 5 cases to ${name}\n`, stderr: "" });
    }
    assert.equal(bytes("blood.jsonl"), bytes("node.jsonl"));
    for (const [name, version] of [["node.jsonl", BLOOD], ["blood.jsonl", NODE]] as const) {
      const r = bloodify(version, ["replay", name, ...ECHO]);
      assert.deepEqual(r, { exit: 0, stdout: "ok   c1\nok   c2\nok   c3\nok   c4\nok   c5\n5 cases, 0 failed\n", stderr: "" });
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
    write("differs.jsonl", header, ...cases, '{"type":"case","id":"\\ud800","args":[],"stdin":"","out":{"exit":1e0,"stdout":"\\ud800","stderr":""}}');
    const report = same(["replay", "differs.jsonl", "--", "cat"]);
    assert.equal(report.exit, 1);
    // Node counts UTF-16 units, so the two halves of an emoji are two characters.
    assert.match(report.stdout, /FAIL half\n {2}stdout: differs at character 1\n/);
    same(["replay", "differs.jsonl", "--json", "--", "cat"]);
  });

  test("report faults, traps and ignored stderr alike", () => {
    write("plain.jsonl", { ...header, timeout_ms: 300 }, differs("c1", "", ""));
    for (const script of ["echo hi; sleep 30", "kill -TERM $$", "exit 101", "echo oops >&2"]) {
      for (const flags of [[], ["--json"], ["--ignore", "stderr"]]) same(["replay", "plain.jsonl", ...flags, "--", "sh", "-c", script]);
    }
    write("two.jsonl", { args: ["a"], stdin: "" }, { args: ["b"], stdin: "" });
    for (const script of ["echo $$", "echo $$ >&2; echo $$", "exit 101", "kill -KILL $$"]) {
      assert.equal(same(["record", "--inputs", "two.jsonl", "--out", "never", "--", "sh", "-c", script]).exit, 1);
    }
  });

  test("give the same message for a bad command line", () => {
    write("one.jsonl", { args: [], stdin: "" });
    const record = (...rest: string[]) => ["record", "--inputs", "one.jsonl", "--out", "x", ...rest];
    for (const args of [
      [], ["--help"], ["-h"], ["nope"], ["é😀"], ["record"], ["replay"], ["record", "--"], ["replay", "a", "--"],
      ["doctor", "--fast"], ["doctor", "x"], ["doctor", "-x"],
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
});
