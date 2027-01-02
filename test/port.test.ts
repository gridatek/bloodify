import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { BIN, ENTRY } from "./bloodify.ts";

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));

function bloodify(cwd: string, args: string[]): Promise<{ exit: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(BIN, [...ENTRY, ...args], { cwd }, (err, stdout, stderr) => resolve({ exit: err ? Number(err.code) : 0, stdout, stderr }));
  });
}

/** examples/slug with its trace. The finished port is in `ready`, for an agent to copy, and the original imports a module. */
const example = join(tmp, "example");
before(async () => {
  cpSync(join(import.meta.dirname, "../examples/slug"), example, { recursive: true });
  renameSync(join(example, "port"), join(example, "ready"));
  renameSync(join(example, "slug.mjs"), join(example, "module.mjs"));
  writeFileSync(join(example, "slug.mjs"), 'import "./module.mjs";\n');
  const r = await bloodify(example, ["record", "--inputs", "in.jsonl", "--out", "trace.jsonl", "--", process.execPath, "slug.mjs"]);
  assert.equal(r.exit, 0, r.stderr);
});

/** Run `port` with an agent that saves what it was told in task-1, task-2 and so on, then does one line of `rounds` in each round. */
async function port(rounds: string[], options: string[] = [], prepare = (_dir: string) => {}) {
  const dir = mkdtempSync(join(tmp, "port-"));
  cpSync(example, dir, { recursive: true });
  prepare(dir);
  writeFileSync(join(dir, "agent.sh"), `n=1; while [ -e task-$n ]; do n=$((n+1)); done\ncat > task-$n\ncase $n in\n${rounds.map((r, i) => `${i + 1}) ${r};;`).join("\n")}\nesac\n`);
  const r = await bloodify(dir, ["port", "trace.jsonl", "--port", "port", ...options, "--", "sh", "agent.sh"]);
  const tasks: string[] = [];
  while (existsSync(join(dir, `task-${tasks.length + 1}`))) tasks.push(readFileSync(join(dir, `task-${tasks.length + 1}`), "utf8"));
  return { ...r, tasks };
}

const WRONG = "cp -r ready port; sed 's/empty result/nothing left/' ready/main.blood > port/main.blood";

describe("port", { skip: noBlood, concurrency: 4 }, () => {
  test("gives the agent the task and the last failure until check passes", async () => {
    const r = await port(["echo I give up; exit 3", WRONG, "cp ready/main.blood port/; echo fixed >&2"]);
    assert.deepEqual([r.exit, r.stderr], [0, "fixed\n"], r.stdout);
    assert.match(r.stdout, /^warn the agent is not sandboxed.*\nwarn every round can cost money, and there can be up to 5\nround 1 of 5\nI give up\nwarn the agent exited 3\nFAIL port: no package.blood in port\nround 2 of 5\nok   permissions\n/);
    assert.match(r.stdout, /\nround 3 of 5\n(ok .*\n){5}port passed\nnote: only gate tries held-out inputs\nnote: file and network side effects are not checked\n$/);
    const [first = "", second = "", third = ""] = r.tasks;
    assert.equal(r.tasks.length, 3);
    assert.ok(first.includes(JSON.stringify([process.execPath, "slug.mjs"])) && first.includes(": trace.jsonl\n") && first.includes(": port\n"));
    assert.doesNotMatch(first, /last check/);
    assert.equal(second, `${first}\nThe last check failed:\n\nFAIL port: no package.blood in port\n`);
    assert.ok(third.startsWith(`${first}\nThe last check failed:\n\nFAIL replay of 7 cases: `));
    // Only the last failure, with the values that differ.
    assert.match(third, /FAIL c6\n.*stderr: differs.*\n.*empty result.*\n.*nothing left/);
    assert.doesNotMatch(third, /no package.blood/);
  });

  test("stops after --rounds, or when a failure comes back", async () => {
    const limited = await port(["true", WRONG], ["--rounds", "2"]);
    assert.deepEqual([limited.exit, limited.tasks.length], [1, 2]);
    assert.match(limited.stdout, /\nstopped: check still fails after round 2\nport failed\n$/);
    const stuck = await port(["true", WRONG, "rm -r port"]);
    assert.deepEqual([stuck.exit, stuck.tasks.length], [1, 3]);
    assert.match(stuck.stdout, /\nround 3 of 5\nFAIL port: .*\nstopped: the same failure came twice\nport failed\n$/);
  });

  test("stops when the agent changed the trace or the original, even if the port is right", async () => {
    for (const [change, message] of [
      ["echo >> trace.jsonl", /the agent changed trace\.jsonl, so/],
      ["rm trace.jsonl", /the agent changed trace\.jsonl, so/],
      ["echo >> slug.mjs", /the agent changed slug\.mjs, so/],
      ["echo 'console.log(1)' > module.mjs", /the original no longer reproduces the trace since the agent ran/],
    ] as const) {
      const r = await port([`cp -r ready port; ${change}`]);
      assert.deepEqual([r.exit, r.tasks.length], [2, 1], change);
      assert.match(r.stderr, message);
      assert.doesNotMatch(r.stdout, /permissions|passed/);
    }
  });

  test("checks a port that is already there first, and starts the agent only when it fails", async () => {
    const passes = await port(["true"], [], (dir) => cpSync(join(dir, "ready"), join(dir, "port"), { recursive: true }));
    assert.deepEqual([passes.exit, passes.stderr, passes.tasks], [0, "", []]);
    assert.match(passes.stdout, /^before round 1\n(ok .*\n){5}the port already passes, so the agent was not started\nport passed\n/);

    const fails = await port(["cp ready/main.blood port/"], [], (dir) => {
      cpSync(join(dir, "ready"), join(dir, "port"), { recursive: true });
      writeFileSync(join(dir, "port/main.blood"), readFileSync(join(dir, "ready/main.blood"), "utf8").replace("empty result", "nothing left"));
    });
    assert.deepEqual([fails.exit, fails.tasks.length], [0, 1]);
    assert.match(fails.tasks[0]!, /\nThe last check failed:\n\nFAIL replay of 7 cases: /);
  });

  test("passes --allow and --ignore stderr on to check, with its warnings, and tells the agent", async () => {
    // Needs both: its caps have .Fs, and its message on stderr differs.
    const needy = `${WRONG}; sed 's/caps: \\[/caps: [.Fs, /' ready/package.blood > port/package.blood`;
    const refused = await port([needy], ["--rounds", "1"]);
    assert.equal(refused.exit, 1);
    assert.match(refused.stdout, /\nFAIL permissions: slug: caps has \.Fs\. .*--allow Fs\n/);
    assert.match(refused.tasks[0]!, /The user also allows: nothing\./);
    const onlyFs = await port([needy], ["--rounds", "1", "--allow", "Fs"]);
    assert.equal(onlyFs.exit, 1);
    assert.match(onlyFs.stdout, /\nFAIL replay of 7 cases/);
    const allowed = await port([needy], ["--rounds", "1", "--allow", "Fs", "--ignore", "stderr"]);
    assert.equal(allowed.exit, 0, allowed.stdout + allowed.stderr);
    assert.match(allowed.stdout, /\nwarn --allow Fs: .*review it before you trust a pass\n/);
    assert.match(allowed.stdout, /\nwarn the original exits 1 in .*c6.*: with --ignore stderr, a port that crashes there can pass\n/);
    assert.match(allowed.tasks[0]!, /The user also allows: Fs\. Only the user can allow more\./);
  });

  test("with a fixture, tells the agent about it and says what check says about writes", async () => {
    const r = await port(["cp -r ready port"], [], (dir) => {
      mkdirSync(join(dir, "files"));
      const [header, ...cases] = readFileSync(join(dir, "trace.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
      writeFileSync(join(dir, "trace.jsonl"), [{ ...header, fixture: "files" }, ...cases].map((line) => JSON.stringify(line) + "\n").join(""));
    });
    assert.equal(r.exit, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /\nport passed\nnote: only gate tries held-out inputs\nnote: network side effects and writes outside the copy of files are not checked\n$/);
    assert.match(r.tasks[0]!, /\n- Every run starts in a fresh copy of this folder, .*: files\n- Never change/);
  });

  test("does not start the agent when the original has already changed", async () => {
    const r = await port(["true"], [], (dir) => writeFileSync(join(dir, "module.mjs"), ""));
    assert.deepEqual([r.exit, r.stdout, r.tasks], [2, "", []]);
    assert.match(r.stderr, /the original no longer reproduces the trace/);
  });

  test("has no option for held-out inputs, and refuses a bad command line", async () => {
    const start = ["port", "trace.jsonl", "--port", "port"];
    for (const [args, message] of [
      [[...start, "--held-out", "held.jsonl", "--", "true"], /Unknown option '--held-out'/],
      [[...start, "--rounds", "0", "--", "true"], /--rounds must be a positive number/],
      [["port", "trace.jsonl", "--", "true"], /port needs --port/],
      [[...start, "--allow", "Stdio", "--", "true"], /--allow takes one of Fs, /],
      [[...start, "--ignore", "stdout", "--", "true"], /--ignore only takes stderr/],
      [start, /missing -- <cmd>/],
      [[...start, "--", "bloodify-no-such-command"], /cannot run bloodify-no-such-command: ENOENT/],
    ] as const) {
      const r = await bloodify(example, [...args]);
      assert.equal(r.exit, 2, args.join(" "));
      assert.match(r.stderr, message);
    }
  });
});
