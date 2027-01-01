# Bloodify

Port existing programs to the [Blood language](https://blood-lang.org) piece by piece, and check every step against the original.

1. **Record** what the original does.
2. **Replay** the same inputs against the Blood port.
3. **Gate** on any difference.

Early development: `doctor`, `record`, `replay` and `gate` work, for command-line programs only. The design is in [CLAUDE.md](CLAUDE.md). What comes next is in the [roadmap](docs/roadmap.md).

## Try it

Needs Node 22.18+ and Blood. Linux and macOS only for now, and macOS is untested. [`examples/slug`](examples/slug) holds a small Node program and its Blood port.

```sh
node node/src/cli.ts doctor

cd examples/slug
node ../../node/src/cli.ts record --inputs in.jsonl --out trace.jsonl -- node slug.mjs
(cd port && blood build -o slug)
node ../../node/src/cli.ts replay trace.jsonl -- port/slug
node ../../node/src/cli.ts gate trace.jsonl --port port --held-out held.jsonl
```

None of these commands check file or network side effects.

## The Blood version

A version of Bloodify written in Blood is in progress in [`blood/`](blood). It has `record` and `replay`, and reads the same traces as the Node version. `doctor` and `gate` are not there yet. The plan and the differences from Node are in [docs/blood-cli.md](docs/blood-cli.md).

Known limit: Ctrl-C stops Bloodify but not the program it is running, which goes on in the background. The Node version stops both.

## Start a port

[`templates/port`](templates/port) is a small Blood program to copy and replace. Its tests run the whole program in memory, so they touch no real files, clock, arguments or streams.

```sh
cp -r templates/port my-port
cd my-port && blood test
```

- Put your program in `run` in `main.blood`. `main` only calls it.
- In a test, `run_case(args, stdin)` takes a trace case's inputs and returns its `exit`, `stdout` and `stderr`. An uncaught failure gives exit 1 and the `blood failure:` line, as in the built program. Add an arm to `run_case` for each new error type in `fails`.
- Inside `provide { Fakes }`, set up files with `std.sys.Fs.write`, variables with `std.sys.Env.Test.set` and the time with `std.sys.Clock.Test.advance`. Afterwards, read the files back to check them, because `gate` does not.
- If the port needs another service, such as `std.sys.Random`, add its fake to `Fakes`. Blood refuses a test that reaches a service without one.
- Keep `caps` in `package.blood` down to what the port uses. A port that keeps the template's `.Fs` needs `gate --allow Fs` (see [Permissions](#permissions)).

## Held-out inputs

`gate` checks the port's permissions, runs `blood check`, `blood test`, a fresh build and the replay, then compares the port with the original on inputs that are not in the trace. That catches a port that hard-codes the recorded outputs.

It only works if the porting agent never sees those inputs, so keep the held-out file out of the agent's workspace and run `gate` yourself or in CI. `gate` refuses a held-out file inside the port folder, but it cannot tell what else the agent can read. In `examples/slug` the file sits next to the port only because it is an example.

The report names the held-out cases that differ, not their values. To see those, `record` the held-out file and `replay` it against the port.

Run `gate` in the folder where you ran `record`, because it runs the original again. If the original no longer reproduces the trace, `gate` exits 2.

## Permissions

A port could pass by running the original program, or by reading files it should not see. `gate` refuses a port that is able to, before any of its code runs:

- `package.blood` must list `caps`, for example `caps: [.Env, .Stdio]`. `.Tty`, `.Clock`, `.Random` and `.Scheduler` are also fine. With these, `blood check` refuses code that reads files or starts programs. Without `caps`, Blood sets no limit.
- C code is refused, in the port (`ffi`) or through a dependency (`allow_ffi`), because it ignores `caps`.
- `test_caps` is refused, because a test that can write files could change the port. An empty list is fine.

Every package in the port's workspace must follow these rules, because `blood test` runs all their tests. Blood reports `caps: []` and no `caps` alike, so a package that needs nothing must still list one, such as `.Stdio`.

If the original really needs more, whoever runs `gate` allows it with `--allow Fs`, `Net`, `Process`, `Db` or `Ffi` (repeat it for several). The port must still declare it in `package.blood`. The porting agent writes that file, so it cannot grant itself an exception.

`gate` cannot tell how a port uses what you allow, so review the port before you trust a pass: its `needs`, and `provide` in `main`, since `provide { std.sys.Host }` grants everything in `caps` without showing in `needs`. With `Process` or `Ffi` it can run the original. With `Fs` it can read the held-out file, or save the held-out inputs for a later attempt.

## Tests

Run them with `node --test '**/*.test.ts'`. Tests that need Blood are skipped when it is not installed. The Blood version's own tests run with `blood test` in `blood/`.
`cli.test.ts`, `gate.test.ts` and `slug.test.ts` run the program named by `BLOODIFY_BIN`, and the Node version when it is not set.
