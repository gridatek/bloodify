import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BIN, ENTRY } from "./bloodify.ts";

const missing = (program: string) => (spawnSync(program, ["--version"]).error ? `${program} is not installed` : false);
const noBlood = missing("blood");
const noPython = missing("python3");
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));
cpSync(join(import.meta.dirname, "../templates/fixed"), tmp, { recursive: true });

// Both print the time, the local hour, two random numbers and three random bytes.
writeFileSync(join(tmp, "app.mjs"), `import { randomBytes } from "node:crypto";
const now = new Date();
console.log(now.getTime(), now.getHours(), Math.random(), Math.random(), randomBytes(3).join(" "));
`);
writeFileSync(join(tmp, "app.py"), `import datetime, os, random, time
now = datetime.datetime.now()
print(int(time.time() * 1000), now.hour, random.random(), random.random(), *os.urandom(3))
`);
writeFileSync(join(tmp, "in.jsonl"), '{"args":[]}\n{"args":[],"stdin":"again"}\n');
const NODE = ["node", "--import", "./fixed.mjs", "app.mjs"];
const PYTHON = ["python3", "fixed.py", "app.py"];

const port = join(tmp, "port");
cpSync(join(tmp, "fixed.blood"), join(port, "fixed.blood"));
writeFileSync(join(port, "package.blood"), `Package {
    name: "port"
    version: "0.1.0"
    entry: "port.main"
    caps: [.Clock, .Env, .Random, .Stdio]
}
`);
writeFileSync(join(port, "main.blood"), `namespace port

pub fn main() needs { std.sys.Clock, std.sys.Env, std.sys.Random, std.sys.Stdio }
    fails { std.os.Errno, std.sys.IoError } {
    let at = fixed_at()
    provide { FixedClock(at), FixedRandom(at) } { run()? }
}

fn run() needs { std.sys.Clock, std.sys.Random, std.sys.Stdio } fails { std.os.Errno, std.sys.IoError } {
    let now = std.sys.Clock.wall()
    let hour: u8 = std.time.at_offset(now, std.sys.Clock.zone_offset(now)?).time.hour
    let a = random_unit()?
    let b = random_unit()?
    let c = std.sys.Random.bytes(3)?
    std.sys.Stdio.write_out("\${now.ns / 1_000_000} $hour $a $b \${c[0]} \${c[1]} \${c[2]}\\n")?
}
`);
writeFileSync(join(port, "main_tests.blood"), `namespace port

test "the same seed gives the same bytes, however they are drawn" {
    provide { std.sys.Random.Fixed, FixedRandom(.Some(5)) } {
        let first = std.sys.Random.bytes(3)?
        let rest = std.sys.Random.bytes(10)?
        assert first == std.rand.stream_bytes(5, 3)
        assert rest == std.rand.stream_bytes(5, 13)[3..13].to_vec()
    }
}

test "without a fixed time, the clock and random values are the ones below" {
    provide { std.sys.Clock.Test, std.sys.Random.Fixed, FixedClock(.None), FixedRandom(.None) } {
        std.sys.Clock.sleep(std.time.seconds(2))
        assert std.sys.Clock.now() == 2_000_000_000
        assert std.sys.Clock.wall().ns == 2_000_000_000
        assert std.sys.Random.bytes(4)? == std.rand.stream_bytes(0, 4)
    }
}
`);

function spawn(file: string, args: string[], fixed?: string, cwd = tmp) {
  const env: NodeJS.ProcessEnv = { ...process.env, TZ: "Asia/Tokyo", XDG_CACHE_HOME: join(tmp, "cache"), BLOODIFY_FIXED: fixed };
  if (fixed === undefined) delete env.BLOODIFY_FIXED;
  const { status, stdout, stderr } = spawnSync(file, args, { cwd, env, encoding: "utf8" });
  return { status, stdout, stderr };
}

const record = (trace: string, cmd: string[], fixed?: string) =>
  spawn(BIN, [...ENTRY, "record", "--inputs", "in.jsonl", "--out", trace, "--env", "TZ", "--env", "BLOODIFY_FIXED", "--", ...cmd], fixed);

const outputs = (trace: string): string[] =>
  readFileSync(join(tmp, trace), "utf8").trim().split("\n").slice(1).map((line) => JSON.parse(line).out.stdout);

for (const [name, cmd, skip] of [["Node", NODE, noBlood], ["Python", PYTHON, noBlood || noPython]] as const) {
  test(`a ${name} original and its port get the same time and random values`, { skip }, () => {
    for (const fixed of ["1700000000000", "951782400123"]) {
      const recorded = record("trace.jsonl", [...cmd], fixed);
      assert.equal(recorded.status, 0, recorded.stderr);
      const [first, second] = outputs("trace.jsonl");
      assert.ok(first!.startsWith(`${fixed} `), first);
      assert.equal(first, second);
      // BLOODIFY_FIXED is not set here, so it must come from the trace.
      const checked = spawn(BIN, [...ENTRY, "check", "trace.jsonl", "--port", "port"]);
      assert.equal(checked.status, 0, checked.stdout + checked.stderr);
    }
  });

  test(`a ${name} original cannot be recorded without a usable BLOODIFY_FIXED`, { skip: name === "Python" && noPython }, () => {
    for (const fixed of ["", "soon", "9000000000001"]) {
      const r = record("bad.jsonl", [...cmd], fixed);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stdout + r.stderr, /c1: exits 101/);
    }
    const direct = spawn(cmd[0]!, cmd.slice(1));
    assert.equal(direct.status, 101);
    assert.match(direct.stderr, /set BLOODIFY_FIXED/);
  });
}

test("the built port uses the real clock and random values in normal use", { skip: noBlood }, () => {
  const lint = spawn("blood", ["lint"], undefined, port);
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  const built = spawn("blood", ["build", "-o", "program"], undefined, port);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const before = Date.now();
  const [a, b] = [1, 2].map(() => spawn(join(port, "program"), []).stdout.split(" "));
  assert.ok(Number(a![0]) >= before && Number(b![0]) <= Date.now());
  assert.notEqual(a![2], b![2]);
});

test("fixed.mjs covers the other ways to read the time and random values", () => {
  writeFileSync(join(tmp, "more.mjs"), `import { getRandomValues, randomBytes, randomUUID } from "node:crypto";
class Mine extends Date {}
const same = [new Date().getTime(), new Mine().getTime(), new (new Date().constructor)().getTime(), Date.parse(Date())];
randomBytes(2, (error, late) => console.log(JSON.stringify({
  same, old: new Date(5).getTime(), isDate: new Mine() instanceof Date, elapsed: [performance.now(), ...process.hrtime([0, 0])],
  bytes: [...first, ...late].join(" "), uuid, other: crypto.randomUUID() !== uuid,
})));
const first = getRandomValues(new Uint8Array(2));
const uuid = randomUUID();
`);
  const r = spawn("node", ["--import", "./fixed.mjs", "more.mjs"], "1700000000000");
  assert.equal(r.status, 0, r.stderr);
  const { uuid, bytes, ...rest } = JSON.parse(r.stdout);
  assert.deepEqual(rest, { same: Array(4).fill(1700000000000), old: 5, isDate: true, elapsed: [0, 0, 0], other: true });
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(spawn("node", ["--import", "./fixed.mjs", "more.mjs"], "1700000000000").stdout, r.stdout);
});

test("fixed.py keeps a program's own seed, and its arguments, waits and time zones", { skip: noPython }, () => {
  writeFileSync(join(tmp, "more.py"), `import asyncio, datetime, random, sys, time, uuid, zoneinfo
print(sys.argv, __name__)
print(time.strftime("%F %H"), time.ctime(), time.gmtime()[3], time.time_ns(), time.perf_counter())
print(datetime.datetime.now(zoneinfo.ZoneInfo("Europe/Paris")), datetime.date.today())
print(uuid.uuid4(), random.randint(1, 6), random.Random().random())
asyncio.run(asyncio.sleep(0.01))
random.seed(42)
print(random.random(), random.Random(42).random())
`);
  const r = spawn("python3", ["fixed.py", "more.py", "x"], "1700000000000");
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "['more.py', 'x'] __main__",
    "2023-11-15 07 Wed Nov 15 07:13:20 2023 22 1700000000000000000 0.0",
    "2023-11-14 23:13:20+01:00 2023-11-15",
  ]);
  assert.equal(lines[4], "0.6394267984578837 0.6394267984578837");
  assert.equal(spawn("python3", ["fixed.py", "more.py", "x"], "1700000000000").stdout, r.stdout);
});
