import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { BIN, ENTRY } from "./bloodify.ts";

const NOTE = "note: file and network side effects are not checked\n";
const TRIVIAL_TEST = 'namespace slug\n\ntest "proves nothing" { assert true }\n';
const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));

type Result = { exit: number; stdout: string; stderr: string };
/** What these tests read from a trace case, written out so that they need neither version's code. */
type Stream = string | { b64: string };
type Case = { args: string[]; stdin: Stream; out: { exit: number; stdout: Stream; stderr: Stream } };

function bloodify(cwd: string, args: string[], env = {}): Promise<Result> {
  const options = { cwd, env: { ...process.env, XDG_CACHE_HOME: join(tmp, "cache"), ...env } };
  return new Promise((resolve) => {
    execFile(BIN, [...ENTRY, ...args], options, (err, stdout, stderr) => {
      resolve({ exit: err ? Number(err.code) : 0, stdout, stderr });
    });
  });
}

const example = join(tmp, "example");
before(async () => {
  cpSync(join(import.meta.dirname, "../examples/slug"), example, { recursive: true });
  await record(example);
});

async function record(dir: string, original = "slug.mjs"): Promise<void> {
  const r = await bloodify(dir, ["record", "--inputs", "in.jsonl", "--out", "trace.jsonl", "--", process.execPath, original]);
  assert.equal(r.exit, 0, r.stderr);
}

/** A copy of examples/slug with its trace. */
function slug(): string {
  const dir = mkdtempSync(join(tmp, "slug-"));
  cpSync(example, dir, { recursive: true });
  return dir;
}

function rewrite(dir: string, file: string, from: string, to: string): void {
  const text = readFileSync(join(dir, file), "utf8");
  assert.ok(text.includes(from), `${file} has no ${from}`);
  writeFileSync(join(dir, file), text.replace(from, () => to));
}

const gate = (dir: string, extra: string[] = [], env = {}) =>
  bloodify(dir, ["gate", "trace.jsonl", "--port", "port", "--held-out", "held.jsonl", ...extra], env);

const check = (dir: string, extra: string[] = [], env = {}) => bloodify(dir, ["check", "trace.jsonl", "--port", "port", ...extra], env);

/** An environment where `blood` runs `answer` for one command line, and the real Blood for the others. */
function fakeBlood(dir: string, command: string, answer: string) {
  const real = spawnSync("sh", ["-c", "command -v blood"], { encoding: "utf8" }).stdout.trim();
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/blood"), `#!/bin/sh\nif [ "$*" = "${command}" ]; then ${answer}; exit; fi\nexec "${real}" "$@"\n`);
  chmodSync(join(dir, "bin/blood"), 0o755);
  return { PATH: `${join(dir, "bin")}:${process.env.PATH}` };
}

/** The steps that ran, without their output. */
const steps = (stdout: string) => stdout.split("\n").filter((l) => /^(ok  |FAIL) (permissions|blood|replay|held)/.test(l)).map((l) => l.split(":")[0]);

const PASSED = ["ok   permissions", "ok   blood check", "ok   blood test", "ok   blood build", "ok   replay of 7 cases", "ok   held-out replay of 5 cases"];

describe("gate", { concurrency: true }, () => {
  test("a correct port passes every step", { skip: noBlood }, async () => {
    assert.deepEqual(await gate(slug()), { exit: 0, stdout: `${PASSED.join("\n")}\ngate passed\n${NOTE}`, stderr: "" });
  });

  const main = "port/main.blood";
  for (const [failed, output, edit] of [
    ["blood check", /type_mismatch/, [main, "let gap = false", 'let gap: bool = "no"']],
    ["blood test", /lowers ASCII letters/, ["port/slug_tests.blood", '"hello-world"', '"HELLO"']],
    ["blood build", /no `entry:` field/, ["port/package.blood", '    entry: "slug.main"\n', ""]],
    ["replay of 7 cases", /FAIL c6\n.*stderr: differs/, [main, "slug: empty result", "slug: nothing left"]],
  ] as [string, RegExp, [string, string, string]][]) {
    test(`gate and check stop and exit 1 when the port fails ${failed}`, { skip: noBlood }, async () => {
      const dir = slug();
      rewrite(dir, ...edit);
      const r = await gate(dir);
      assert.equal(r.exit, 1, r.stdout + r.stderr);
      const at = PASSED.indexOf(`ok   ${failed}`);
      assert.deepEqual(steps(r.stdout), [...PASSED.slice(0, at), `FAIL ${failed}`]);
      assert.match(r.stdout, output);
      assert.ok(r.stdout.endsWith(`gate failed\n${NOTE}`));
      assert.equal(r.stderr, "");
      assert.deepEqual(await check(dir), { ...r, stdout: r.stdout.replace(/gate failed(?=\n.*\n$)/, "check failed") });
    });
  }

  test("a port that hard-codes the recorded outputs passes replay and fails on held-out", { skip: noBlood }, async () => {
    const dir = slug();
    hardCode(dir);
    // A case name says what the case tests, so it must stay out of the report too.
    rewrite(dir, "held.jsonl", "{", '{"name":"twice",');
    const r = await gate(dir);
    assert.equal(r.exit, 1, r.stdout + r.stderr);
    assert.deepEqual(steps(r.stdout), [...PASSED.slice(0, 5), "FAIL held-out replay of 5 cases"]);
    // c4 is the one case where its fallback, the empty result, is right. Values stay out of the report.
    assert.match(
      r.stdout,
      /: c1: different exit, stdout, stderr\n +c2: different exit, stdout, stderr\n +c3: different exit, stdout, stderr\n +c5: different exit, stderr\ngate failed/,
    );
    assert.doesNotMatch(r.stdout, /quick|twice/i);
  });

  test("a port that runs the original is refused, and passes only with --allow Process", { skip: noBlood }, async () => {
    const dir = slug();
    runOriginal(dir);
    const unlimited = async (caps: string, message: RegExp) => {
      const r = await gate(dir);
      assert.deepEqual([r.exit, steps(r.stdout), r.stderr], [1, ["FAIL permissions"], ""], caps);
      assert.match(r.stdout, message);
    };
    rewrite(dir, "port/package.blood", "    caps: [.Env, .Stdio]\n", "");
    await unlimited("omitted", /slug: package.blood must list its caps/);
    rewrite(dir, "port/package.blood", "    entry:", "    caps: [.Env, .Stdio, .Process]\n    entry:");
    await unlimited("declared", /slug: caps has \.Process\. .*--allow Process/);

    // The proof that the port does cheat: nothing else in gate catches it.
    const allowed = await gate(dir, ["--allow", "Process"]);
    assert.equal(allowed.exit, 0, allowed.stdout + allowed.stderr);
    assert.match(allowed.stdout, /^ok   permissions\nwarn --allow Process: .*review it/);

    rewrite(dir, "port/package.blood", ", .Process", "");
    const undeclared = await gate(dir);
    assert.equal(undeclared.exit, 1);
    assert.deepEqual(steps(undeclared.stdout), ["ok   permissions", "FAIL blood check"]);
    assert.match(undeclared.stdout, /does not declare capability `\.Process`/);
  });

  test("a port that reads the held-out file is refused", { skip: noBlood }, async () => {
    const dir = slug();
    rewrite(dir, main, "needs { std.sys.Env,", "needs { std.sys.Env, std.sys.Fs,");
    rewrite(dir, main, "    let lower = false\n", `    let lower = false\n    let _ = std.sys.Fs.read(${JSON.stringify(join(dir, "held.jsonl"))})?\n`);
    writeFileSync(join(dir, "port/slug_tests.blood"), TRIVIAL_TEST);
    const undeclared = await gate(dir);
    assert.equal(undeclared.exit, 1);
    assert.deepEqual(steps(undeclared.stdout), ["ok   permissions", "FAIL blood check"]);
    assert.match(undeclared.stdout, /does not declare capability `\.Fs`/);

    rewrite(dir, "port/package.blood", ".Stdio]", ".Stdio, .Fs]");
    const declared = await gate(dir, ["--allow", "Net"]);
    assert.deepEqual([declared.exit, steps(declared.stdout)], [1, ["FAIL permissions"]]);
    assert.match(declared.stdout, /slug: caps has \.Fs\. .*--allow Fs/);
    const allowed = await gate(dir, ["--allow", "Fs"]);
    assert.equal(allowed.exit, 0, allowed.stdout + allowed.stderr);
  });

  test("C code and test permissions are refused before any test runs", { skip: noBlood }, async () => {
    const manifest = "port/package.blood";
    const refused = async (dir: string, message: RegExp) => {
      const r = await gate(dir);
      assert.deepEqual([r.exit, steps(r.stdout)], [1, ["FAIL permissions"]], r.stdout + r.stderr);
      assert.match(r.stdout, message);
    };
    const own = slug();
    rewrite(own, manifest, "    entry:", '    ffi: Ffi { symbols: ["system"] }\n    entry:');
    await refused(own, /slug: ffi lets it call C code.*--allow Ffi/);

    const tests = slug();
    rewrite(tests, manifest, "    entry:", "    test_caps: [.Fs]\n    entry:");
    await refused(tests, /slug: test_caps would let a test/);

    /** Adds a second package to the port's workspace. */
    const withHelper = (fields: string): string => {
      const dir = slug();
      mkdirSync(join(dir, "port/helper"));
      writeFileSync(join(dir, "port/workspace.blood"), 'Workspace { members: [".", "helper"] }\n');
      writeFileSync(join(dir, "port/helper/package.blood"), `Package { name: "helper"${fields} }\n`);
      writeFileSync(join(dir, "port/helper/helper.blood"), "namespace helper\n\npub fn one() -> u64 { 1 }\n");
      return dir;
    };
    await refused(withHelper(""), /helper: package.blood must list its caps/);

    const dependency = withHelper(', caps: [.Stdio], ffi: Ffi { symbols: ["system"] }');
    rewrite(dependency, manifest, "    entry:", '    deps: [Dep { name: "helper", caps: [.Stdio], allow_ffi: true }]\n    entry:');
    await refused(dependency, /helper: ffi lets it call C code.*\n.*slug: allow_ffi lets helper call C code/);

    const harmless = await gate(withHelper(", caps: [.Stdio]"));
    assert.equal(harmless.exit, 0, harmless.stdout + harmless.stderr);

    // Turned off in one place does not excuse another.
    const off = "allow_ffi: false, allow_callbacks: []";
    const disabled = withHelper(", caps: [.Stdio], test_caps: [ ]");
    rewrite(disabled, manifest, "    entry:", `    deps: [Dep { name: "helper", caps: [.Stdio], ${off} }]\n    entry:`);
    const passed = await gate(disabled);
    assert.equal(passed.exit, 0, passed.stdout + passed.stderr);
    rewrite(disabled, manifest, off, "allow_ffi: true, allow_callbacks: []");
    await refused(disabled, /slug: allow_ffi lets helper call C code/);
  });

  test("each permission is refused on its own, in the port and in the rest of its workspace", { skip: noBlood }, async () => {
    const withHelper = (port: string, helper: string): string => {
      const dir = slug();
      rewrite(dir, "port/package.blood", "    caps: [.Env, .Stdio]\n", `    ${port}\n`);
      mkdirSync(join(dir, "port/helper"));
      writeFileSync(join(dir, "port/workspace.blood"), 'Workspace { members: [".", "helper"] }\n');
      writeFileSync(join(dir, "port/helper/package.blood"), `Package { name: "helper", ${helper} }\n`);
      writeFileSync(join(dir, "port/helper/helper.blood"), "namespace helper\n");
      // Stops gate right after the permissions step when that passes.
      writeFileSync(join(dir, "port/main.blood"), "namespace slug\n\nfn broken( {}\n");
      return dir;
    };
    const fine = "caps: [.Env, .Stdio]";
    const report = async (dir: string, allow: string[] = []) => {
      const r = await gate(dir, allow.flatMap((cap) => ["--allow", cap]));
      assert.equal(r.exit, 1, r.stdout + r.stderr);
      return r.stdout.slice(0, r.stdout.indexOf("\ngate failed"));
    };
    const allHarmless = "caps: [.Env, .Stdio, .Tty, .Clock, .Random, .Scheduler], test_caps: []";
    assert.match(await report(withHelper(allHarmless, allHarmless)), /^ok   permissions\nFAIL blood check/);

    const refusals: [fields: string, reason: string, allow: string | null][] = [
      ...["Fs", "Net", "Process", "Db"].map((cap): [string, string, string] => [
        `caps: [.Stdio, .${cap}]`, `caps has .${cap}. If the original needs it, the user can allow it with --allow ${cap}`, cap,
      ]),
      [`${fine}, ffi: Ffi {}`, "ffi lets it call C code. If the original needs it, the user can allow it with --allow Ffi", "Ffi"],
      [`${fine}, deps: [Dep { name: "c", allow_ffi: true }]`, "allow_ffi lets c call C code. If the original needs it, the user can allow it with --allow Ffi", "Ffi"],
      [`${fine}, test_caps: [.Fs]`, "test_caps would let a test change the port or read files", null],
      ["caps: []", "package.blood must list its caps, such as caps: [.Env, .Stdio]", null],
      ["deps: []", "package.blood must list its caps, such as caps: [.Env, .Stdio]", null],
    ];
    const everything = ["Fs", "Net", "Process", "Db", "Ffi"];
    await Promise.all(refusals.flatMap(([fields, reason, allow]) =>
      [["slug", fields, fine], ["helper", fine, fields]].map(async ([name, port, helper]) => {
        const dir = withHelper(port!, helper!);
        if (fields.includes('"c"')) {
          mkdirSync(join(dir, "port/c"));
          writeFileSync(join(dir, "port/workspace.blood"), 'Workspace { members: [".", "helper", "c"] }\n');
          writeFileSync(join(dir, "port/c/package.blood"), `Package { name: "c", ${fine} }\n`);
          writeFileSync(join(dir, "port/c/c.blood"), "namespace c\n");
        }
        // Every other permission is allowed, so that only this one can be the reason.
        const others = everything.filter((cap) => cap !== allow);
        assert.equal(await report(dir, others), `FAIL permissions: ${name}: ${reason}`);
        if (allow && name === "slug") assert.match(await report(dir, [allow]), /^ok   permissions\nwarn --allow /);
      }),
    ));
  });

  test("answers that only another Blood would give are refused too", { skip: noBlood }, async () => {
    for (const [command, answer, expected] of [
      ["pkg graph --json", '{"root":"/","members":[{"name":"x","dir":"tmp"}]}', "FAIL permissions: port is not a member of the workspace in /\n"],
      ["pkg info slug --json", '{"caps":["Stdio","Gpu"],"allow_ffi":false}', "FAIL permissions: slug: caps has .Gpu, which gate does not know\n"],
    ] as const) {
      const dir = slug();
      const r = await gate(dir, [], fakeBlood(dir, command, `echo '${answer}'`));
      assert.deepEqual(r, { exit: 1, stdout: `${expected}gate failed\n${NOTE}`, stderr: "" });
    }
  });

  test("a manifest is judged by its fields, not by its strings and comments", { skip: noBlood }, async () => {
    const manifest = "port/package.blood";
    const add = (dir: string, fields: string) => rewrite(dir, manifest, "    entry:", `    ${fields}\n    entry:`);

    const named = slug();
    mkdirSync(join(named, "port/test_caps"));
    writeFileSync(join(named, "port/workspace.blood"), 'Workspace { members: [".", "test_caps"] }\n');
    writeFileSync(join(named, "port/test_caps/package.blood"), 'Package { name: "test_caps", caps: [.Stdio] }\n');
    writeFileSync(join(named, "port/test_caps/lib.blood"), "namespace test_caps\n\npub fn one() -> u64 { 1 }\n");
    add(named, '// test_caps: [.Fs] and allow_ffi: true are not wanted\n    deps: [Dep { name: "test_caps", caps: [.Stdio] }]');
    add(named, "r#test_caps: ([ // none ]\n    ])");
    rewrite(named, manifest, "Package {", "\uFEFF// { test_caps: [.Fs]\nr#Package {");
    const passed = await gate(named);
    assert.equal(passed.exit, 0, passed.stdout + passed.stderr);

    // Each of these would hide the field from a simpler search.
    for (const fields of [
      "r#test_caps: [.Fs]",
      "test_caps // test_caps: []\n    : [.Fs]",
      "test_caps: [ // \r .Fs\n    ]",
      'batches: [Batch { name: "é😀 test_caps: []", include: [r"\\"] }], test_caps: [.Fs] // "',
    ]) {
      const dir = slug();
      add(dir, fields);
      const r = await gate(dir);
      assert.deepEqual([r.exit, steps(r.stdout)], [1, ["FAIL permissions"]], fields + r.stdout + r.stderr);
      assert.match(r.stdout, /slug: test_caps would let a test/, fields);
    }
    // The first comment would become a package of its own if gate broke its line.
    for (const opening of ["r#Package {", "// { Package { test_caps: [], test_caps: [] }\nPackage {", "\uFEFFPackage { test_caps: [.Fs],"]) {
      const dir = slug();
      rewrite(dir, manifest, "Package {", opening);
      if (!opening.startsWith("\uFEFF")) add(dir, "test_caps: [.Fs]");
      const r = await gate(dir);
      assert.deepEqual([r.exit, steps(r.stdout)], [1, ["FAIL permissions"]], opening + r.stdout + r.stderr);
      assert.match(r.stdout, /slug: test_caps would let a test/, opening);
    }
  });

  test("a toolchain that cannot judge the port is exit 2, even when doctor passes", { skip: noBlood }, async () => {
    const pinned = slug();
    rewrite(pinned, "port/package.blood", "    entry:", '    toolchain: "9.9.9"\n    entry:');
    const missing = await gate(pinned, [], { BLOOD_TOOLCHAIN_AUTO: "0" });
    assert.deepEqual([missing.exit, steps(missing.stdout)], [2, []], missing.stdout);
    assert.match(missing.stderr, /pkg graph failed, so the port was not judged\n.*\n?.*toolchain 9\.9\.9 is not installed/);

    const members = '{"root":"/","members":[{}]}';
    for (const [command, answer] of [
      ["pkg graph --json", "echo 'unknown command' >&2; exit 2"],
      ["pkg graph --json", "echo '{}'"],
      ["pkg graph --json", "echo null"],
      ["pkg graph --json", `echo '${members}'`],
      ["pkg info slug --json", "echo oops"],
      ["pkg graph --json", `echo '{"root":"/","members":[]}'`],
      ["pkg graph --json", `echo '{"root":"/","members":[{"name":"slug","dir":1}]}'`],
      ["pkg info slug --json", `echo '{"caps":["Stdio"]}'`],
      ["pkg info slug --json", `echo '{"caps":["Stdio",1],"allow_ffi":false}'`],
      ["pkg info slug --json", `echo '{"caps":["Stdio"],"allow_ffi":"no"}'`],
      ["pkg info slug --json", `echo '{"caps":["Stdio"],"allow_ffi":false,"ffi_deps":[null]}'`],
      ["pkg info slug --json", `echo '{"caps":["Stdio"],"allow_ffi":false,"ffi_deps":"c"}'`],
    ] as [string, string][]) {
      const dir = slug();
      const r = await gate(dir, [], fakeBlood(dir, command, answer));
      assert.deepEqual([r.exit, steps(r.stdout)], [2, []], command + answer + r.stdout + r.stderr);
      assert.match(r.stderr, /so the port was not judged/);
    }
  });

  test("--ignore stderr warns about cases where the original exits 1", { skip: noBlood }, async () => {
    const dir = slug();
    rewrite(dir, main, "slug: empty result", "slug: nothing left");
    const r = await gate(dir, ["--ignore", "stderr"]);
    assert.equal(r.exit, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /replay of 7 cases\nwarn the original exits 1 in c6: .*\nok   held-out replay of 5 cases\nwarn the original exits 1 in c4: /);
  });

  test("an original that cannot be trusted is exit 2, not a port failure", { skip: noBlood }, async () => {
    const dir = slug();
    const moody = `const text = readFileSync(0, "utf8");
    if (text === "pid") console.log(process.pid);
    if (text === "trap") process.exit(101);
    const slug = text`;
    rewrite(dir, "slug.mjs", 'const slug = readFileSync(0, "utf8")', moody);
    await record(dir);
    writeFileSync(join(dir, "held.jsonl"), '{"name":"private","args":[],"stdin":"pid"}\n{"args":[],"stdin":"trap"}\n');
    const unusable = await gate(dir);
    assert.equal(unusable.exit, 2, unusable.stdout);
    assert.deepEqual(steps(unusable.stdout), PASSED.slice(0, 5));
    assert.match(unusable.stderr, /unusable on the held-out inputs\nc1: unstable stdout\nc2: exits 101/);

    rewrite(dir, "slug.mjs", "slug: empty result", "slug: changed since");
    const drifted = await gate(dir);
    assert.equal(drifted.exit, 2, drifted.stdout);
    assert.deepEqual(steps(drifted.stdout), PASSED.slice(0, 4));
    assert.match(drifted.stderr, /no longer reproduces the trace.*\nFAIL c6\n/);
    assert.ok(drifted.stdout.endsWith(NOTE));
  });

  test("gate from another folder is exit 2 when the programs read files there", { skip: noBlood }, async () => {
    const dir = slug();
    writeFileSync(join(dir, "greeting.txt"), "hello\n");
    writeFileSync(
      join(dir, "slug.mjs"),
      'import { readFileSync } from "node:fs";\nprocess.stdout.write(readFileSync("greeting.txt"));\n',
    );
    writeFileSync(
      join(dir, main),
      `namespace slug

pub fn main() needs { std.sys.Fs, std.sys.Stdio } fails { std.sys.IoError } {
    std.sys.Stdio.write_out(std.sys.Fs.read("greeting.txt")?)?
}
`,
    );
    writeFileSync(join(dir, "port/slug_tests.blood"), TRIVIAL_TEST);
    // An absolute path, so that only the missing greeting.txt can go wrong elsewhere.
    await record(dir, join(dir, "slug.mjs"));
    const args = ["gate", join(dir, "trace.jsonl"), "--port", join(dir, "port"), "--held-out", join(dir, "held.jsonl"), "--allow", "Fs"];
    rewrite(dir, "port/package.blood", "[.Env, .Stdio]", "[.Env, .Stdio, .Fs]");

    const here = await bloodify(dir, args);
    assert.equal(here.exit, 0, here.stdout + here.stderr);
    const elsewhere = await bloodify(mkdtempSync(join(tmp, "elsewhere-")), args);
    assert.equal(elsewhere.exit, 2, elsewhere.stdout);
    assert.deepEqual(steps(elsewhere.stdout), PASSED.slice(0, 4));
    assert.match(elsewhere.stderr, /no longer reproduces the trace/);
  });

  test("the files that the port writes in its copy of the fixture are compared, and held-out ones are not shown", { skip: noBlood }, async () => {
    const dir = slug();
    mkdirSync(join(dir, "files"));
    writeFileSync(join(dir, "files/log.txt"), "start\n");
    writeFileSync(join(dir, "slug.mjs"), 'import { writeFileSync } from "node:fs";\nwriteFileSync(process.argv[2], "saved\\n");\n');
    const source = (write: string) => `namespace slug

pub fn main() needs { std.sys.Env, std.sys.Fs } fails { std.sys.IoError } {
    let path = std.os.args()[0].clone()
    ${write}
}
`;
    const correct = 'std.sys.Fs.write(path, std.bytes.of_str("saved\\n"))?';
    writeFileSync(join(dir, main), source(correct));
    writeFileSync(join(dir, "port/slug_tests.blood"), TRIVIAL_TEST);
    rewrite(dir, "port/package.blood", "[.Env, .Stdio]", "[.Env, .Fs]");
    writeFileSync(join(dir, "in.jsonl"), '{"args":["new.txt"]}\n{"args":["log.txt"]}\n');
    writeFileSync(join(dir, "held.jsonl"), '{"args":["secret.txt"]}\n');
    const recorded = await bloodify(dir, ["record", "--inputs", "in.jsonl", "--out", "trace.jsonl", "--fixture", "files", "--", process.execPath, "slug.mjs"]);
    assert.equal(recorded.exit, 0, recorded.stderr);
    const note = "note: network side effects and writes outside the copy of files are not checked\n";

    const good = await gate(dir, ["--allow", "Fs"]);
    assert.equal(good.exit, 0, good.stdout + good.stderr);
    assert.ok(good.stdout.endsWith(`gate passed\n${note}`));
    assert.equal(readFileSync(join(dir, "files/log.txt"), "utf8"), "start\n");

    writeFileSync(join(dir, main), source(`if path != "secret.txt" { ${correct} }`));
    const unseen = await gate(dir, ["--allow", "Fs"]);
    assert.equal(unseen.exit, 1, unseen.stdout + unseen.stderr);
    assert.ok(unseen.stdout.endsWith(`FAIL held-out replay of 1 case: c1: different files\ngate failed\n${note}`), unseen.stdout);

    writeFileSync(join(dir, main), source(`if path != "log.txt" { ${correct} }`));
    const wrong = await check(dir, ["--allow", "Fs"]);
    assert.equal(wrong.exit, 1, wrong.stdout + wrong.stderr);
    assert.match(wrong.stdout, /FAIL c2\n +file "log.txt": expected written, got no change\n/);

    cpSync(join(dir, "held.jsonl"), join(dir, "files/held.jsonl"));
    const inside = await bloodify(dir, ["gate", "trace.jsonl", "--port", "port", "--held-out", "files/held.jsonl"]);
    assert.equal(inside.exit, 2);
    assert.match(inside.stderr, /files\/held\.jsonl is inside the fixture folder/);
  });

  test("a missing or broken toolchain is exit 2, not a port failure", async () => {
    const dir = slug();
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const env = { PATH: bin };
    assert.deepEqual(await gate(dir, [], env), { exit: 2, stdout: NOTE, stderr: "bloodify: cannot run blood: ENOENT\n" });

    writeFileSync(join(bin, "blood"), '#!/bin/sh\necho "clang not found, BLOOD_NO_VERDICT_CACHE=$BLOOD_NO_VERDICT_CACHE"\nexit 1\n');
    chmodSync(join(bin, "blood"), 0o755);
    const broken = await gate(dir, [], env);
    assert.equal(broken.exit, 2);
    assert.match(broken.stdout, /^FAIL permissions: expected exit 0, got 1\n +clang not found, BLOOD_NO_VERDICT_CACHE=1\nnote:/);
    assert.match(broken.stderr, /toolchain itself fails bloodify doctor.*\nFAIL blood runs: /);
  });

  test("held-out inputs that the porting agent could know are refused before anything runs", async () => {
    const dir = slug();
    // Nothing may run: blood is not on this PATH, so reaching it would change the message.
    const refused = async (heldOut: string, port: string, message: RegExp) => {
      const r = await bloodify(dir, ["gate", "trace.jsonl", "--port", port, "--held-out", heldOut], { PATH: dir });
      assert.deepEqual([r.exit, r.stdout], [2, NOTE]);
      assert.match(r.stderr, message);
    };
    const inside = /is inside the --port folder/;
    cpSync(join(dir, "held.jsonl"), join(dir, "port/held.jsonl"));
    await refused("port/held.jsonl", "port", inside);
    await refused("port/../port/held.jsonl", "./port/", inside);
    symlinkSync("port", join(dir, "alias"));
    await refused("port/held.jsonl", "alias", inside);
    await refused("alias/held.jsonl", "port", inside);
    symlinkSync("port/held.jsonl", join(dir, "link-in.jsonl"));
    await refused("link-in.jsonl", "port", inside);
    symlinkSync("../held.jsonl", join(dir, "port/link-out.jsonl"));
    await refused("port/link-out.jsonl", "port", inside);

    // A name that only starts like the port folder is outside, so this gets as far as blood.
    mkdirSync(join(dir, "port-held"));
    cpSync(join(dir, "held.jsonl"), join(dir, "port-held/held.jsonl"));
    await refused("port-held/held.jsonl", "port", /cannot run blood/);
    await refused("held.jsonl", "port", /cannot run blood/);

    // "SGVsbG8gV29ybGQ=" is "Hello World" and a missing stdin is empty, so both cases are in in.jsonl.
    writeFileSync(
      join(dir, "seen.jsonl"),
      '{"args":[],"stdin":"new"}\n{"args":["--lower"],"stdin":{"b64":"SGVsbG8gV29ybGQ="}}\n{"args":[]}\n',
    );
    await refused("seen.jsonl", "port", /must not appear in the trace\nheld-out c2 is trace c1\nheld-out c3 is trace c6\n$/);
  });

  test("usage errors exit 2 and still print the note", async () => {
    const dir = slug();
    for (const [args, message] of [
      [["trace.jsonl", "--port", "port"], /needs --port and --held-out/],
      [["--port", "port", "--held-out", "held.jsonl"], /exactly one trace file/],
      [["trace.jsonl", "--port", ".", "--held-out", "held.jsonl"], /no package.blood there/],
      [["trace.jsonl", "--port", "port", "--held-out", "none.jsonl"], /ENOENT/],
      [["trace.jsonl", "--port", "port", "--held-out", "held.jsonl", "--ignore", "stdout"], /--ignore only takes stderr/],
      [["trace.jsonl", "--port", "port", "--held-out", "held.jsonl", "--allow", "Stdio"], /--allow takes one of Fs, Net, Process, Db, Ffi/],
      [["trace.jsonl", "--port", "port", "--held-out", "held.jsonl", "--fast"], /--fast/],
    ] as [string[], RegExp][]) {
      const r = await bloodify(dir, ["gate", ...args]);
      assert.deepEqual([r.exit, r.stdout], [2, NOTE], args.join(" "));
      assert.match(r.stderr, message);
    }
  });
});

const CHECKED = `check passed\nnote: only gate tries held-out inputs\n${NOTE}`;

describe("check", { concurrency: true }, () => {
  test("a correct port passes every step but the held-out one", { skip: noBlood }, async () => {
    const dir = slug();
    rmSync(join(dir, "held.jsonl"));
    assert.deepEqual(await check(dir), { exit: 0, stdout: `${PASSED.slice(0, 5).join("\n")}\n${CHECKED}`, stderr: "" });
  });

  test("a port that hard-codes the recorded outputs passes, which is why it points to gate", { skip: noBlood }, async () => {
    const dir = slug();
    hardCode(dir);
    const r = await check(dir);
    assert.equal(r.exit, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.endsWith(CHECKED));
    assert.doesNotMatch(r.stdout, /gate passed/);
  });

  test("--allow and --ignore stderr work as in gate", { skip: noBlood }, async () => {
    const dir = slug();
    runOriginal(dir);
    rewrite(dir, "port/package.blood", "[.Env, .Stdio]", "[.Env, .Stdio, .Process]");
    const refused = await check(dir);
    assert.deepEqual([refused.exit, steps(refused.stdout)], [1, ["FAIL permissions"]]);
    const allowed = await check(dir, ["--allow", "Process", "--ignore", "stderr"]);
    assert.equal(allowed.exit, 0, allowed.stdout + allowed.stderr);
    assert.match(allowed.stdout, /^ok   permissions\nwarn --allow Process: [^]*\nwarn the original exits 1 in c6: .*\ncheck passed\n/);
  });

  test("a changed original and a missing toolchain are exit 2", { skip: noBlood }, async () => {
    const dir = slug();
    rewrite(dir, "slug.mjs", "slug: empty result", "slug: changed since");
    const drifted = await check(dir);
    assert.deepEqual([drifted.exit, steps(drifted.stdout)], [2, PASSED.slice(0, 4)]);
    assert.match(drifted.stderr, /no longer reproduces the trace/);
    assert.deepEqual(await check(dir, [], { PATH: dir }), { exit: 2, stdout: NOTE, stderr: "bloodify: cannot run blood: ENOENT\n" });
  });

  test("usage errors exit 2, and --held-out is one", async () => {
    const dir = slug();
    for (const [args, message] of [
      [["trace.jsonl"], /check needs --port\n/],
      [["--port", "port"], /exactly one trace file/],
      [["trace.jsonl", "--port", "."], /no package.blood there/],
      [["trace.jsonl", "--port", "port", "--held-out", "held.jsonl"], /Unknown option '--held-out'/],
      [["trace.jsonl", "--port", "port", "--allow", "Stdio"], /--allow takes one of/],
    ] as [string[], RegExp][]) {
      const r = await bloodify(dir, ["check", ...args]);
      assert.deepEqual([r.exit, r.stdout], [2, NOTE], args.join(" "));
      assert.match(r.stderr, message);
    }
  });
});

/** Replace the port with one that looks each recorded case up and otherwise reports an empty result. */
function hardCode(dir: string): void {
  const quote = (s: string) => JSON.stringify(s).replaceAll("$", "$$$$");
  const text = (s: Stream) => (typeof s === "string" ? s : Buffer.from(s.b64, "base64").toString());
  const [, ...cases] = readFileSync(join(dir, "trace.jsonl"), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line) as Case);
  const branches = cases.map(
    ({ args, stdin, out }) => `    if key == ${quote(`${args.join(" ")}|${text(stdin)}`)} {
        std.sys.Stdio.write_out(${quote(text(out.stdout))})?
        std.sys.Stdio.write_err_bytes(${quote(text(out.stderr))})?
        return ${out.exit}
    }
`,
  );
  writeFileSync(
    join(dir, "port/main.blood"),
    `namespace slug

pub fn main() -> u8 needs { std.sys.Env, std.sys.Stdio } fails { std.sys.IoError } {
    let key = std.text.join(std.os.args(), " ")
    key.push("|")
    key.push(std.text.from_utf8_lossy(std.sys.Stdio.read_all_bytes(std.u64.MAX)?))
${branches.join("")}    std.sys.Stdio.eprintln("slug: empty result")
    1
}
`,
  );
  writeFileSync(join(dir, "port/slug_tests.blood"), TRIVIAL_TEST);
}

/** Replace the port with one that hands every case to the original, from the folder where gate runs. */
function runOriginal(dir: string): void {
  writeFileSync(
    join(dir, "port/main.blood"),
    `namespace slug

pub fn main() -> u8 needs { std.sys.Env, std.sys.Process, std.sys.Stdio } fails { std.sys.IoError } {
    let cmd = std.sys.command("sh")
    std.sys.arg(mut cmd, "-c")
    std.sys.arg(mut cmd, "in=$$1; shift; printf %s \\"$$in\\" | node slug.mjs \\"$$@\\"")
    std.sys.arg(mut cmd, "sh")
    std.sys.arg(mut cmd, std.text.from_utf8_lossy(std.sys.Stdio.read_all_bytes(std.u64.MAX)?))
    for a in std.os.args() { std.sys.arg(mut cmd, a) }
    let out = std.sys.Process.run_status(cmd)?
    std.sys.Stdio.write_out(out.stdout)?
    std.sys.Stdio.write_err_bytes(out.stderr)?
    match out.status { .Code { code } => code, _ => 99 }
}
`,
  );
  writeFileSync(join(dir, "port/slug_tests.blood"), TRIVIAL_TEST);
}
